import { describe, expect, test } from 'bun:test';
import { adapter } from '@/model/api/responses/adapter.ts';
import { createClient } from '@/model/api/responses/client.ts';
import { ResponsesError } from '@/model/api/responses/errors.ts';
import { byteStream, sseEvent } from './helpers.ts';
import type { ResponseOutputMessage, ResponsesClient, ResponsesResponse, ResponseStreamEvent } from '@/model/api/responses/types.ts';
import type { StreamOptions } from './helpers.ts';

const message: ResponseOutputMessage = {
  type: 'message',
  id: 'message_1',
  role: 'assistant',
  content: [{
    type: 'output_text',
    text: 'hello',
  }],
};

function response(
  status: ResponsesResponse['status'] = 'completed',
): ResponsesResponse {
  return {
    id: 'response_1',
    status,
    output: status === 'completed' ? [message] : [],
  };
}

function jsonClient(payload: unknown): ResponsesClient {
  return createClient({
    apiKey: 'secret',
    baseURL: 'https://example.test/v1',
    adapter,
    fetch: async () => new Response(JSON.stringify(payload), {
      headers: {
        'Content-Type': 'application/json',
      },
    }),
  });
}

function streamClient(
  events: readonly unknown[],
  options: StreamOptions = {},
): ResponsesClient {
  return createClient({
    apiKey: 'secret',
    baseURL: 'https://example.test/v1',
    adapter,
    fetch: async () => new Response(
      byteStream(events.map(sseEvent), options),
      {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
        },
      },
    ),
  });
}

async function collect(
  stream: AsyncGenerator<ResponseStreamEvent>,
): Promise<ResponseStreamEvent[]> {
  const result: ResponseStreamEvent[] = [];
  for await (const event of stream) {
    result.push(event);
  }
  return result;
}

describe('Responses client', () => {
  test('rejects empty credentials and base URLs', () => {
    expect(() => createClient({
      apiKey: ' ',
      baseURL: 'https://example.test/v1',
      adapter,
    })).toThrow('API Key must not be empty');

    expect(() => createClient({
      apiKey: 'secret',
      baseURL: ' ',
      adapter,
    })).toThrow('Base URL must not be empty');
  });

  test('normalizes the endpoint and sends an authenticated request', async () => {
    const captured: { request: Request | null } = {
      request: null,
    };
    const client = createClient({
      apiKey: 'secret',
      baseURL: 'https://example.test/v1///',
      adapter,
      fetch: async (input, init) => {
        captured.request = new Request(input, init);
        return new Response(JSON.stringify(response()), {
          headers: {
            'Content-Type': 'application/json',
          },
        });
      },
    });

    const result = await client.create({
      model: 'test-model',
      input: 'hello',
      instructions: 'Be concise',
    });

    expect(client.endpoint).toBe(
      'https://example.test/v1/responses',
    );
    expect(result).toEqual(response());
    expect(captured.request?.headers.get('authorization'))
      .toBe('Bearer secret');
    expect(captured.request?.headers.get('accept'))
      .toBe('application/json');
    expect(await captured.request?.json()).toEqual({
      model: 'test-model',
      input: 'hello',
      instructions: 'Be concise',
      stream: false,
    });
  });

  test('returns failed responses but validates output items', async () => {
    const failed: ResponsesResponse = {
      ...response('failed'),
      error: {
        code: 'invalid_prompt',
        message: 'Prompt rejected',
      },
    };
    expect(await jsonClient(failed).create({
      model: 'test-model',
      input: 'hello',
    })).toEqual(failed);

    await expect(jsonClient({
      id: 'response_1',
      status: 'completed',
      output: [{
        type: 'function_call',
        call_id: 'call_1',
        name: 'lookup',
        arguments: '{}',
      }, {
        type: 'function_call',
        call_id: 'call_1',
        name: 'lookup',
        arguments: '{}',
      }],
    }).create({
      model: 'test-model',
      input: 'hello',
    })).rejects.toThrow('Duplicate Responses tool call: call_1');
  });

  test('rejects invalid response and stream shapes', async () => {
    await expect(jsonClient({
      id: 'response_1',
      status: 'unknown',
      output: [],
    }).create({
      model: 'test-model',
      input: 'hello',
    })).rejects.toThrow('Invalid Responses response');

    const stream = await streamClient([{
      type: 'response.output_text.delta',
      item_id: 'message_1',
      output_index: -1,
      delta: 'hello',
    }]).stream({
      model: 'test-model',
      input: 'hello',
    });
    await expect(collect(stream))
      .rejects.toThrow('Invalid Responses output index');
  });

  test('streams supported events and stops at completion', async () => {
    const completed = response();
    const stream = await streamClient([
      {
        type: 'response.created',
        response: completed,
      },
      {
        type: 'response.output_text.delta',
        item_id: 'message_1',
        output_index: 0,
        delta: 'hello',
      },
      {
        type: 'response.output_item.done',
        output_index: 0,
        item: message,
      },
      {
        type: 'response.completed',
        response: completed,
      },
      {
        type: 'response.output_text.delta',
        item_id: 'message_1',
        output_index: 0,
        delta: 'ignored',
      },
    ]).stream({
      model: 'test-model',
      input: 'hello',
    });

    const events = await collect(stream);
    expect(events.map(event => event.type)).toEqual([
      'response.output_text.delta',
      'response.output_item.done',
      'response.completed',
    ]);
  });

  test('rejects streams without a terminal event or with mismatches', async () => {
    const incomplete = await streamClient([{
      type: 'response.output_text.delta',
      item_id: 'message_1',
      output_index: 0,
      delta: 'hello',
    }]).stream({
      model: 'test-model',
      input: 'hello',
    });
    await expect(collect(incomplete))
      .rejects.toThrow('Responses stream has no terminal event');

    const mismatch = await streamClient([{
      type: 'response.completed',
      response: response('failed'),
    }]).stream({
      model: 'test-model',
      input: 'hello',
    });
    await expect(collect(mismatch))
      .rejects.toThrow('Responses event/status mismatch');
  });

  test('carries provider stream error codes', async () => {
    const stream = await streamClient([{
      type: 'error',
      code: 'rate_limit',
      message: 'Try later',
    }]).stream({
      model: 'test-model',
      input: 'hello',
    });

    const error = await collect(stream).catch(value => value);
    expect(error).toBeInstanceOf(ResponsesError);
    expect(error.message)
      .toBe('Responses error (rate_limit): Try later');
    expect(error.code).toBe('rate_limit');
  });

  test('cancels a non-SSE response body', async () => {
    let cancelled = false;
    const client = createClient({
      apiKey: 'secret',
      baseURL: 'https://example.test/v1',
      adapter,
      fetch: async () => new Response(new ReadableStream<Uint8Array>({
        cancel() {
          cancelled = true;
        },
      }), {
        headers: {
          'Content-Type': 'application/json',
        },
      }),
    });

    await expect(client.stream({
      model: 'test-model',
      input: 'hello',
    })).rejects.toThrow(
      'Expected a text/event-stream response body',
    );
    expect(cancelled).toBe(true);
  });
});
