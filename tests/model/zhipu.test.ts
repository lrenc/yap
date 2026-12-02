import { describe, expect, test } from 'bun:test';
import { createClient } from '@/model/api/responses/client.ts';
import type {
  ResponseCreateParams,
  ResponseStreamEvent,
} from '@/model/api/responses/types.ts';
import { zhipu } from '@/model/providers/zhipu.ts';
import { byteStream, sseEvent } from './helpers.ts';

const config = {
  apiKey: 'test-key',
  baseURL: zhipu.baseURL,
  adapter: zhipu.adapter,
};

async function collect(
  stream: AsyncGenerator<ResponseStreamEvent>,
): Promise<ResponseStreamEvent[]> {
  const result: ResponseStreamEvent[] = [];
  for await (const event of stream) {
    result.push(event);
  }
  return result;
}

describe('Zhipu Responses adapter', () => {
  test('encodes unsupported fields and normalizes the response', async () => {
    const captured: { request: Request | null } = {
      request: null,
    };
    const client = createClient({
      ...config,
      fetch: async (input, init) => {
        captured.request = new Request(input, init);
        return new Response(JSON.stringify({
          id: 'response_glm',
          status: 'completed',
          output: [{
            type: 'reasoning',
            id: 'reasoning_1',
            status: 'completed',
            content: {
              type: 'reasoning_text',
              text: 'private reasoning',
            },
          }, {
            type: 'message',
            id: 'message_1',
            role: 'assistant',
            status: 'completed',
            content: {
              type: 'output_text',
              text: 'hello',
            },
          }],
        }), {
          headers: {
            'Content-Type': 'application/json',
          },
        });
      },
    });
    const params: ResponseCreateParams = {
      model: 'glm-5.4',
      instructions: 'Be concise',
      input: [{
        role: 'user',
        content: 'hello',
      }, {
        type: 'reasoning',
        id: 'reasoning_old',
        summary: [{
          type: 'summary_text',
          text: 'old summary',
        }],
        content: [{
          type: 'reasoning_text',
          text: 'old reasoning',
        }],
      }, {
        type: 'message',
        id: 'message_old',
        role: 'assistant',
        content: [
          {
            type: 'output_text',
            text: 'old answer',
          },
          {
            type: 'refusal',
            refusal: 'old refusal',
          },
        ],
      }, {
        type: 'function_call',
        id: 'item_1',
        call_id: 'call_1',
        name: 'lookup',
        arguments: '{"id":1}',
      }, {
        type: 'function_call_output',
        call_id: 'call_1',
        output: '{"found":true}',
      }],
      tools: [{
        type: 'function',
        name: 'lookup',
        description: 'Look up a value',
        parameters: {
          type: 'object',
        },
        strict: true,
      }],
      tool_choice: 'auto',
      parallel_tool_calls: false,
      include: ['reasoning.encrypted_content'],
      store: false,
      reasoning: {
        effort: 'max',
      },
    };

    const response = await client.create(params);

    expect(await captured.request?.json()).toEqual({
      model: 'glm-5.4',
      instructions: 'Be concise',
      input: [{
        type: 'message',
        role: 'user',
        content: 'hello',
      }, {
        type: 'reasoning',
        content: {
          type: 'reasoning_text',
          text: 'old reasoning',
        },
      }, {
        type: 'message',
        role: 'assistant',
        content: [{
          type: 'output_text',
          text: 'old answer',
        }, {
          type: 'output_text',
          text: 'old refusal',
        }],
      }, {
        type: 'function_call',
        name: 'lookup',
        call_id: 'call_1',
        arguments: '{"id":1}',
      }, {
        type: 'function_call_output',
        call_id: 'call_1',
        output: '{"found":true}',
      }],
      tools: [{
        type: 'function',
        name: 'lookup',
        description: 'Look up a value',
        parameters: {
          type: 'object',
        },
      }],
      tool_choice: 'auto',
      store: false,
      reasoning: {
        effort: 'max',
      },
      stream: false,
    });
    expect(response.output).toEqual([{
      type: 'reasoning',
      id: 'reasoning_1',
      summary: [],
      content: [{
        type: 'reasoning_text',
        text: 'private reasoning',
      }],
    }, {
      type: 'message',
      id: 'message_1',
      role: 'assistant',
      content: [{
        type: 'output_text',
        text: 'hello',
      }],
    }]);
  });

  test('normalizes output item and terminal stream events', async () => {
    const reasoning = {
      type: 'reasoning',
      id: 'reasoning_1',
      status: 'completed',
      content: {
        type: 'reasoning_text',
        text: 'private reasoning',
      },
    };
    const message = {
      type: 'message',
      id: 'message_1',
      role: 'assistant',
      status: 'completed',
      content: {
        type: 'output_text',
        text: 'hello',
      },
    };
    const completed = {
      id: 'response_glm',
      status: 'completed',
      output: [reasoning, message],
    };
    const client = createClient({
      ...config,
      fetch: async () => new Response(byteStream([
        sseEvent({
          type: 'response.reasoning_text.delta',
          item_id: 'reasoning_1',
          output_index: 0,
          delta: 'private reasoning',
        }),
        sseEvent({
          type: 'response.output_text.delta',
          item_id: 'message_1',
          output_index: 1,
          delta: 'hello',
        }),
        sseEvent({
          type: 'response.output_item.done',
          output_index: 0,
          item: reasoning,
        }),
        sseEvent({
          type: 'response.output_item.done',
          output_index: 1,
          item: message,
        }),
        sseEvent({
          type: 'response.completed',
          response: completed,
        }),
      ]), {
        headers: {
          'Content-Type': 'text/event-stream',
        },
      }),
    });

    const events = await collect(await client.stream({
      model: 'glm-5.4',
      input: 'hello',
      tools: [{
        type: 'function',
        name: 'lookup',
        description: 'Look up a value',
        parameters: {
          type: 'object',
        },
        strict: true,
      }],
      parallel_tool_calls: false,
    }));

    expect(events.map(event => event.type)).toEqual([
      'response.output_text.delta',
      'response.output_item.done',
      'response.output_item.done',
      'response.completed',
    ]);
    const reason = events[1];
    expect(reason?.type).toBe('response.output_item.done');
    if (reason?.type === 'response.output_item.done') {
      expect(reason.item).toEqual({
        type: 'reasoning',
        id: 'reasoning_1',
        summary: [],
        content: [{
          type: 'reasoning_text',
          text: 'private reasoning',
        }],
      });
    }
  });

  test('rejects unsupported tool choices before sending', async () => {
    let called = false;
    const client = createClient({
      ...config,
      fetch: async () => {
        called = true;
        throw new Error('fetch should not run');
      },
    });

    await expect(client.create({
      model: 'glm-5.4',
      input: 'hello',
      tool_choice: {
        type: 'function',
        name: 'lookup',
      },
    })).rejects.toThrow(
      'Responses supports only auto or none tool_choice',
    );
    expect(called).toBe(false);
  });
});
