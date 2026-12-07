import { describe, expect, test } from 'bun:test';
import { TimeoutError } from '@/model/transport/errors.ts';
import { HttpError, postJson } from '@/model/transport/http.ts';
import { readSSE } from '@/model/transport/sse.ts';
import { byteStream } from './helpers.ts';
import type { SSEEvent } from '@/model/transport/sse.ts';

async function collect(
  body: ReadableStream<Uint8Array>,
  idleTimeout?: number,
): Promise<SSEEvent[]> {
  const result: SSEEvent[] = [];
  const options = idleTimeout === undefined
    ? {}
    : { idleTimeout };
  for await (const event of readSSE(body, options)) {
    result.push(event);
  }
  return result;
}

async function within<T>(
  action: Promise<T>,
  timeout = 250,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      action,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Stream cancellation timed out'));
        }, timeout);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

describe('HTTP transport', () => {
  test('posts JSON with defaults and preserves caller headers', async () => {
    const captured: { request: Request | null } = {
      request: null,
    };
    const response = await postJson(
      'https://example.test/v1/responses',
      { value: 42 },
      {
        fetch: async (input, init) => {
          captured.request = new Request(input, init);
          return new Response('{}');
        },
        headers: {
          Accept: 'text/event-stream',
          'X-Trace': 'trace-1',
        },
      },
    );

    expect(response.status).toBe(200);
    expect(captured.request?.method).toBe('POST');
    expect(captured.request?.headers.get('content-type'))
      .toBe('application/json');
    expect(captured.request?.headers.get('accept'))
      .toBe('text/event-stream');
    expect(captured.request?.headers.get('x-trace'))
      .toBe('trace-1');
    expect(await captured.request?.json()).toEqual({ value: 42 });
  });

  test('exposes bounded HTTP errors', async () => {
    const body = 'x'.repeat(250);
    const action = postJson('https://example.test', {}, {
      fetch: async () => new Response(body, {
        status: 400,
        headers: {
          'X-Error': 'invalid',
        },
      }),
    });

    const error = await action.catch(value => value);
    expect(error).toBeInstanceOf(HttpError);
    expect(error.message).toBe(`HTTP 400: ${'x'.repeat(200)}...`);
    expect(error.body).toBe(body);
    expect(error.headers.get('x-error')).toBe('invalid');
  });

  test('trims whitespace around HTTP error messages', async () => {
    const body = '{"error":{"code":"permission_denied"}}\n';
    const action = postJson('https://example.test', {}, {
      fetch: async () => new Response(body, { status: 403 }),
    });

    const error = await action.catch(value => value);
    expect(error.message)
      .toBe('HTTP 403: {"error":{"code":"permission_denied"}}');
    expect(error.body).toBe(body);
  });

  test('turns request timeouts into TimeoutError', async () => {
    const action = postJson('https://example.test', {}, {
      timeout: 5,
      fetch: (_, init) => new Promise((_, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new Error('aborted')),
          { once: true },
        );
      }),
    });

    const error = await action.catch(value => value);
    expect(error).toBeInstanceOf(TimeoutError);
    expect(error.message).toBe('Request timed out after 5ms');
  });
});

describe('SSE transport', () => {
  test('parses fields, multi-line data, and split CRLF', async () => {
    const events = await collect(byteStream([
      'event: update\r',
      '\nid: 7\r\ndata: first\r',
      '\ndata: second\r\n\r',
      '\n',
    ]));

    expect(events).toEqual([{
      event: 'update',
      data: 'first\nsecond',
      id: '7',
    }]);
  });

  test('decodes UTF-8 split across chunks', async () => {
    const bytes = new TextEncoder().encode('data: 😀\n\n');
    const split = Math.floor(bytes.length / 2);

    expect(await collect(byteStream([
      bytes.slice(0, split),
      bytes.slice(split),
    ]))).toEqual([{
      event: 'message',
      data: '😀',
      id: undefined,
    }]);
  });

  test('ignores events without data and incomplete tails', async () => {
    expect(await collect(byteStream([
      'event: ping\n\n',
      'data: complete\n\n',
      'data: incomplete\n',
    ]))).toEqual([{
      event: 'message',
      data: 'complete',
      id: undefined,
    }]);
  });

  test('cancels the body when the consumer returns early', async () => {
    let cancelled = false;
    const events = readSSE(byteStream(
      ['data: first\n\n'],
      {
        close: false,
        onCancel() {
          cancelled = true;
        },
      },
    ));

    expect((await events.next()).done).toBe(false);
    await events.return(undefined);

    expect(cancelled).toBe(true);
  });

  test('cancels and unblocks an idle reader when aborted', async () => {
    let cancelled = false;
    const controller = new AbortController();
    const events = readSSE(byteStream([], {
      close: false,
      onCancel() {
        cancelled = true;
      },
    }), {
      signal: controller.signal,
    });

    const next = events.next();
    await Promise.resolve();
    controller.abort();

    expect(await within(next)).toEqual({
      value: undefined,
      done: true,
    });
    expect(cancelled).toBe(true);
  });

  test('rejects and cancels an idle stream', async () => {
    let cancelled = false;
    const events = readSSE(byteStream([], {
      close: false,
      onCancel() {
        cancelled = true;
      },
    }), {
      idleTimeout: 5,
    });

    await expect(events.next()).rejects.toBeInstanceOf(TimeoutError);
    expect(cancelled).toBe(true);
  });
});
