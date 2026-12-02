import { describe, expect, test } from 'bun:test';
import { ResponsesError } from '@/model/api/responses/errors.ts';
import {
  SSEError,
  TimeoutError,
} from '@/model/transport/errors.ts';
import {
  HttpError,
} from '@/model/transport/http.ts';
import { cancellable } from '@/model/transport/stream.ts';

describe('transport errors', () => {
  test('preserves timeout and SSE error metadata', () => {
    const timeout = new TimeoutError('timed out', 25);
    const sse = new SSEError('invalid stream');

    expect(timeout).toMatchObject({
      name: 'TimeoutError',
      message: 'timed out',
      timeout: 25,
    });
    expect(sse).toMatchObject({
      name: 'SSEError',
      message: 'invalid stream',
    });
  });

  test('preserves provider error code and cause', () => {
    const cause = new Error('root cause');
    const error = new ResponsesError('provider failed', {
      code: 'rate_limit',
      cause,
    });

    expect(error.name).toBe('ResponsesError');
    expect(error.code).toBe('rate_limit');
    expect(error.cause).toBe(cause);
  });

  test('uses the HTTP status text when the response body is empty', () => {
    const response = new Response('', {
      status: 503,
      statusText: 'Service Unavailable',
    });
    const error = new HttpError(response, ' ');

    expect(error.message).toBe('HTTP 503: Service Unavailable');
    expect(error.status).toBe(503);
    expect(error.body).toBe(' ');
    expect(error.headers).toBe(response.headers);
  });
});

describe('cancellable', () => {
  test('forwards a complete stream without invoking cleanup', async () => {
    let cancelled = 0;
    const source = (async function* values() {
      yield 1;
      yield 2;
    })();
    const values: number[] = [];

    for await (const value of cancellable(source, async () => {
      cancelled += 1;
    })) {
      values.push(value);
    }

    expect(values).toEqual([1, 2]);
    expect(cancelled).toBe(0);
  });

  test('cleans up when the consumer returns early', async () => {
    let cancelled = 0;
    const source = (async function* values() {
      yield 1;
      yield 2;
    })();
    const events = cancellable(source, async () => {
      cancelled += 1;
    });

    await events.next();
    await events.return(undefined);

    expect(cancelled).toBe(1);
  });

  test('cleans up when an error is injected', async () => {
    let cancelled = 0;
    const source = (async function* values() {
      yield 1;
    })();
    const events = cancellable(source, async () => {
      cancelled += 1;
    });

    await events.next();
    await expect(events.throw(new Error('stop'))).rejects
      .toThrow('stop');

    expect(cancelled).toBe(1);
  });
});
