import { describe, expect, test } from 'bun:test';
import { Run } from '@/run/run.ts';
import { History } from '@/run/history.ts';
import type {
  ResponsesClient,
  ResponseCreateParams,
  ResponsesResponse,
  ResponseStreamEvent,
} from '@/model/api/responses/types.ts';
import type {
  AgentEvent,
  RunConfigSnapshot,
} from '@/run/types.ts';

function response(
  id: string,
  text: string,
  totalTokens?: number,
): ResponsesResponse {
  return {
    id,
    status: 'completed',
    output: [{
      type: 'message',
      id: `${id}_message`,
      role: 'assistant',
      content: [{ type: 'output_text', text }],
    }],
    ...(totalTokens === undefined
      ? {}
      : {
        usage: {
          input_tokens: totalTokens - 1,
          output_tokens: 1,
          total_tokens: totalTokens,
        },
      }),
  };
}

function reasoningResponse(
  id: string,
  text: string,
  totalTokens: number,
): ResponsesResponse {
  return {
    ...response(id, text, totalTokens),
    output: [{
      type: 'reasoning',
      id: `${id}_reasoning`,
      summary: [{
        type: 'summary_text',
        text: 'old private reasoning',
      }],
    }, {
      type: 'message',
      id: `${id}_message`,
      role: 'assistant',
      content: [{ type: 'output_text', text }],
    }],
  };
}

function callResponse(
  id: string,
  callId: string,
  argumentId: number,
  totalTokens: number,
): ResponsesResponse {
  return {
    id,
    status: 'completed',
    output: [{
      type: 'function_call',
      id: `${id}_call`,
      call_id: callId,
      name: 'read',
      arguments: JSON.stringify({ id: argumentId }),
    }],
    usage: {
      input_tokens: totalTokens - 50,
      output_tokens: 50,
      total_tokens: totalTokens,
    },
  };
}

function model(client: ResponsesClient): RunConfigSnapshot['model'] {
  return {
    id: 'test',
    name: 'Test',
    providerId: 'test',
    api: 'responses',
    client,
    contextWindow: 2_000,
    reasoningEfforts: ['none', 'low', 'high'],
    params: { max_output_tokens: 100 },
    compaction: {
      inputLimitRatio: 0.05,
      triggerRatio: 0.9,
      keepRecentMinRatio: 0.03,
      keepRecentTargetRatio: 0.05,
      summaryMaxTokens: 30,
      summaryReasoningEffort: 'low',
      safetyMarginTokens: 0,
    },
  };
}

function collect(stream: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  return (async () => {
    const events: AgentEvent[] = [];
    for await (const event of stream) {
      events.push(event);
    }
    return events;
  })();
}

function run(
  history: History,
  config: RunConfigSnapshot,
  content: string,
): Promise<{
  result: Awaited<ReturnType<Run['execute']>>;
  events: AgentEvent[];
}> {
  const value = new Run(history, {
    streaming: true,
    resolveRunConfig: () => config,
  });
  return (async () => ({
    result: await value.execute([content]),
    events: await collect(value.stream),
  }))();
}

describe('context runtime', () => {
  test('compacts before a request when compatible usage crosses the trigger', async () => {
    const normal: ResponseCreateParams[] = [];
    const summaries: ResponseCreateParams[] = [];
    let turns = 0;
    const client: ResponsesClient = {
      endpoint: 'https://example.test/responses',
      async create(params) {
        summaries.push(structuredClone(params));
        return response('summary', 'brief');
      },
      async stream(params): Promise<AsyncGenerator<ResponseStreamEvent>> {
        normal.push(structuredClone(params));
        turns += 1;
        const value = turns === 1
          ? response('old', 'o'.repeat(3_000), 1_850)
          : response('new', 'done');
        return (async function* events(): AsyncGenerator<ResponseStreamEvent> {
          yield { type: 'response.completed', response: value };
        })();
      },
    };
    const history = new History();
    const config: RunConfigSnapshot = {
      model: model(client),
      instructions: 'Be concise',
      tools: [],
    };
    const first = new Run(history, {
      streaming: true,
      resolveRunConfig: () => config,
    });
    await first.execute(['first']);
    await collect(first.stream);

    const second = new Run(history, {
      streaming: true,
      resolveRunConfig: () => config,
    });
    const result = await second.execute(['next']);
    const events = await collect(second.stream);

    expect(result.stopReason).toBe('completed');
    expect(events.map(event => event.type)).toEqual([
      'contextUsage',
      'compactionStart',
      'compactionEnd',
      'turnStart',
      'textDone',
      'contextUsage',
      'done',
    ]);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({
      reasoning: { effort: 'low' },
      max_output_tokens: 30,
    });
    expect(summaries[0]).not.toHaveProperty('tools');
    expect(history.contextStart).toBe(2);
    expect(normal.at(-1)?.input).toMatchObject([
      { role: 'developer' },
      { role: 'user', content: 'brief' },
      { role: 'user', content: 'next' },
    ]);
  });

  test('compacts between complete tool cycles in the active turn', async () => {
    const summaries: ResponseCreateParams[] = [];
    const normal: ResponseCreateParams[] = [];
    let requests = 0;
    const client: ResponsesClient = {
      endpoint: 'https://example.test/responses',
      async create(params) {
        summaries.push(structuredClone(params));
        return response('summary', 'brief');
      },
      async stream(params): Promise<AsyncGenerator<ResponseStreamEvent>> {
        normal.push(structuredClone(params));
        requests += 1;
        let value: ResponsesResponse;
        if (requests === 1) {
          value = callResponse('first', 'call-1', 1, 500);
        } else if (requests === 2) {
          value = callResponse('second', 'call-2', 2, 1_850);
        } else {
          value = response('third', 'done');
        }
        return (async function* events(): AsyncGenerator<ResponseStreamEvent> {
          yield { type: 'response.completed', response: value };
        })();
      },
    };
    const history = new History();
    const config: RunConfigSnapshot = {
      model: model(client),
      instructions: 'Be concise',
      tools: [{
        name: 'read',
        description: 'Read',
        parameters: { type: 'object' },
        async execute(args) {
          const { id } = args as { id: number };
          return id === 1
            ? 'a'.repeat(800)
            : 'b'.repeat(60);
        },
      }],
    };

    const result = await run(history, config, 'read both');

    expect(result.result.stopReason).toBe('completed');
    expect(summaries).toHaveLength(1);
    expect(history.contextStart).toBe(3);
    expect(JSON.stringify(normal.at(-1)?.input)).toContain(
      '## Current Request',
    );
    expect(normal.at(-1)?.input).toMatchObject([
      { role: 'developer' },
      {
        role: 'user',
        content: expect.stringContaining('read both'),
      },
      {
        type: 'function_call',
        call_id: 'call-2',
      },
      {
        type: 'function_call_output',
        call_id: 'call-2',
      },
    ]);
    expect(result.events.map(event => event.type)).toContain(
      'compactionStart',
    );
  });

  test('recompacts while merging the previous summary', async () => {
    const normal: ResponseCreateParams[] = [];
    const summaries: ResponseCreateParams[] = [];
    let responseCount = 0;
    let summaryCount = 0;
    const client: ResponsesClient = {
      endpoint: 'https://example.test/responses',
      async create(params) {
        summaries.push(structuredClone(params));
        summaryCount += 1;
        return response(
          `summary-${summaryCount}`,
          `brief ${summaryCount}`,
        );
      },
      async stream(params): Promise<AsyncGenerator<ResponseStreamEvent>> {
        normal.push(structuredClone(params));
        responseCount += 1;
        let value: ResponsesResponse;
        if (responseCount === 1) {
          value = response('first', 'f'.repeat(3_000), 1_850);
        } else if (responseCount === 2) {
          value = response('second', 's'.repeat(3_000), 1_850);
        } else {
          value = response('third', 'done');
        }
        return (async function* events(): AsyncGenerator<ResponseStreamEvent> {
          yield { type: 'response.completed', response: value };
        })();
      },
    };
    const history = new History();
    const config: RunConfigSnapshot = {
      model: model(client),
      instructions: 'Be concise',
      tools: [],
    };

    await run(history, config, 'first');
    await run(history, config, 'second');
    const final = await run(history, config, 'third');

    expect(final.result.stopReason).toBe('completed');
    expect(summaries).toHaveLength(2);
    expect(JSON.stringify(summaries[1]?.input)).toContain('brief 1');
    expect(JSON.stringify(summaries[1]?.input)).toContain('second');
    expect(history.contextStart).toBe(4);
    expect(history.summary).toBe('brief 2');
    expect(normal.at(-1)?.input).toMatchObject([
      { role: 'developer' },
      { role: 'user', content: 'brief 2' },
      { role: 'user', content: 'third' },
    ]);
  });

  test('rejects queued user input whose combined size exceeds five percent', async () => {
    let requests = 0;
    const client: ResponsesClient = {
      endpoint: 'https://example.test/responses',
      async create() {
        throw new Error('not used');
      },
      async stream() {
        requests += 1;
        throw new Error('not used');
      },
    };
    const history = new History();
    const pendingRun = new Run(history, {
      streaming: true,
      resolveRunConfig: () => ({
        model: {
          ...model(client),
          contextWindow: 1_000,
        },
        instructions: 'Be concise',
        tools: [],
      }),
    });
    const message = 'x'.repeat(80);
    const result = await pendingRun.execute([message, message]);
    await collect(pendingRun.stream);

    expect(result.stopReason).toBe('error');
    expect(result.error).toBeInstanceOf(Error);
    expect(String(result.error)).toContain(
      'User input exceeds the context limit',
    );
    expect(requests).toBe(0);
    expect(history.getHistory()).toEqual([]);
  });

  test('does not commit when summary generation fails', async () => {
    let normalCount = 0;
    const client: ResponsesClient = {
      endpoint: 'https://example.test/responses',
      async create() {
        throw new Error('summary unavailable');
      },
      async stream(): Promise<AsyncGenerator<ResponseStreamEvent>> {
        normalCount += 1;
        const value = response('first', 'f'.repeat(3_000), 1_850);
        return (async function* events(): AsyncGenerator<ResponseStreamEvent> {
          yield { type: 'response.completed', response: value };
        })();
      },
    };
    const history = new History();
    const config: RunConfigSnapshot = {
      model: model(client),
      instructions: 'Be concise',
      tools: [],
    };

    await run(history, config, 'first');
    const failed = await run(history, config, 'second');

    expect(normalCount).toBe(1);
    expect(failed.result.stopReason).toBe('error');
    expect(failed.events.map(event => event.type)).toEqual([
      'contextUsage',
      'compactionStart',
      'compactionEnd',
      'done',
    ]);
    expect(failed.events.find(event => (
      event.type === 'compactionEnd'
    ))).toMatchObject({
      type: 'compactionEnd',
      status: 'error',
    });
    expect(history.contextStart).toBe(0);
    expect(history.summary).toBe('');
  });

  test('does not commit when compaction is cancelled', async () => {
    let summaryStarted = false;
    let normalCount = 0;
    const client: ResponsesClient = {
      endpoint: 'https://example.test/responses',
      async create(_params, options) {
        summaryStarted = true;
        return new Promise<ResponsesResponse>((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            reject(options.signal?.reason);
          }, { once: true });
        });
      },
      async stream(): Promise<AsyncGenerator<ResponseStreamEvent>> {
        normalCount += 1;
        const value = response('first', 'f'.repeat(3_000), 1_850);
        return (async function* events(): AsyncGenerator<ResponseStreamEvent> {
          yield { type: 'response.completed', response: value };
        })();
      },
    };
    const history = new History();
    const config: RunConfigSnapshot = {
      model: model(client),
      instructions: 'Be concise',
      tools: [],
    };
    await run(history, config, 'first');

    const value = new Run(history, {
      streaming: true,
      resolveRunConfig: () => config,
    });
    const execution = value.execute(['second']);
    await waitFor(() => summaryStarted);
    value.cancel();
    const result = await execution;
    const events = await collect(value.stream);

    expect(normalCount).toBe(1);
    expect(result.stopReason).toBe('cancelled');
    expect(events.map(event => event.type)).toEqual([
      'contextUsage',
      'compactionStart',
      'compactionEnd',
      'done',
    ]);
    expect(events.find(event => (
      event.type === 'compactionEnd'
    ))).toMatchObject({
      type: 'compactionEnd',
      status: 'cancelled',
    });
    expect(history.contextStart).toBe(0);
    expect(history.summary).toBe('');
  });

  test('does not reuse usage across models and drops old reasoning', async () => {
    const secondRequests: ResponseCreateParams[] = [];
    let summaries = 0;
    const firstClient: ResponsesClient = {
      endpoint: 'https://first.example/responses',
      async create() {
        throw new Error('not used');
      },
      async stream(): Promise<AsyncGenerator<ResponseStreamEvent>> {
        const value = reasoningResponse(
          'first',
          'first answer',
          1_850,
        );
        return (async function* events(): AsyncGenerator<ResponseStreamEvent> {
          yield { type: 'response.completed', response: value };
        })();
      },
    };
    const secondClient: ResponsesClient = {
      endpoint: 'https://second.example/responses',
      async create() {
        summaries += 1;
        return response('unexpected-summary', 'unexpected');
      },
      async stream(params): Promise<AsyncGenerator<ResponseStreamEvent>> {
        secondRequests.push(structuredClone(params));
        return (async function* events(): AsyncGenerator<ResponseStreamEvent> {
          yield {
            type: 'response.completed',
            response: response('second', 'second answer'),
          };
        })();
      },
    };
    const history = new History();
    const first = model(firstClient);
    const second = {
      ...model(secondClient),
      id: 'other',
      providerId: 'other',
    };

    await run(history, {
      model: first,
      instructions: 'Be concise',
      tools: [],
    }, 'first');
    const switched = await run(history, {
      model: second,
      instructions: 'Be concise',
      tools: [],
    }, 'second');

    expect(switched.result.stopReason).toBe('completed');
    expect(summaries).toBe(0);
    expect(switched.events.map(event => event.type))
      .not.toContain('compactionStart');
    expect(secondRequests).toHaveLength(1);
    expect(secondRequests[0]?.input).not.toContainEqual(
      expect.objectContaining({ type: 'reasoning' }),
    );
  });
});

async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 1_000;
  while (!condition()) {
    if (Date.now() >= deadline) {
      throw new Error('Condition was not met');
    }
    await new Promise(resolve => setTimeout(resolve, 0));
  }
}
