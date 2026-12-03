import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Agent } from '@/agent/agent.ts';
import { History } from '@/run/history.ts';
import { Health } from '@/run/health.ts';
import { Run } from '@/run/run.ts';
import { Session } from '@/session/session.ts';
import type { AgentEvent, RunConfigSnapshot } from '@/run/types.ts';
import type {
  FunctionCall,
  ResponsesClient,
  ResponsesResponse,
  ResponseCreateParams,
  ResponseStreamEvent,
} from '@/model/api/responses/types.ts';
import type {
  AgentModel,
  CompactionConfig,
  Model,
} from '@/model/types.ts';
import { DEFAULT_PROMPT } from '@/prompt/default.ts';
import { PromptStore } from '@/prompt/store.ts';
import { SettingsStore } from '@/settings/store.ts';
import type { Tool, ToolDiff } from '@/tools/types.ts';
import { createClient } from '@/model/api/responses/client.ts';
import { adapter } from '@/model/api/responses/adapter.ts';

const testCompaction: CompactionConfig = {
  inputLimitRatio: 0.05,
  triggerRatio: 0.9,
  keepRecentMinRatio: 0.03,
  keepRecentTargetRatio: 0.05,
  summaryMaxTokens: 8_192,
  safetyMarginTokens: 4_096,
};

function textResponse(text: string): ResponsesResponse {
  return {
    id: `response_${text}`,
    status: 'completed',
    output: [{
      type: 'message',
      id: `message_${text}`,
      role: 'assistant',
      content: [{ type: 'output_text', text }],
    }],
  };
}

function callResponse(name = 'echo'): ResponsesResponse {
  return {
    id: 'response_tool',
    status: 'completed',
    output: [{
      type: 'function_call',
      id: 'call_item',
      call_id: 'call_1',
      name,
      arguments: '{"value":"hello"}',
    }],
  };
}

function client(
  respond: (params: ResponseCreateParams) => ResponsesResponse,
): ResponsesClient {
  return {
    endpoint: 'https://example.test/responses',
    async create(params) {
      return respond(params);
    },
    async stream(params): Promise<AsyncGenerator<ResponseStreamEvent>> {
      const response = respond(params);
      return (async function* events(): AsyncGenerator<ResponseStreamEvent> {
        for (const item of response.output) {
          if (item.type === 'message') {
            const part = item.content[0];
            if (part?.type === 'output_text') {
              yield {
                type: 'response.output_text.delta',
                item_id: item.id,
                output_index: 0,
                delta: part.text,
              };
            }
          }
        }
        yield { type: 'response.completed', response };
      })();
    },
  };
}

function model(value: ResponsesClient): AgentModel {
  return {
    id: 'test-model',
    name: 'Test Model',
    providerId: 'test',
    api: 'responses',
    client: value,
    contextWindow: 128_000,
    reasoningEfforts: ['low', 'high'],
    params: { max_output_tokens: 1_024 },
    compaction: testCompaction,
  };
}

function createRun(
  value: ResponsesClient,
  options: {
    history?: History;
    tools?: readonly Tool[];
    signal?: AbortSignal;
    streaming?: boolean;
  } = {},
): Run {
  const config: RunConfigSnapshot = {
    model: model(value),
    instructions: 'Be concise',
    tools: options.tools ?? [],
  };
  return new Run(options.history ?? new History(), {
    streaming: options.streaming ?? true,
    resolveRunConfig: () => config,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
}

async function collect(
  stream: AsyncIterable<AgentEvent>,
): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of stream) {
    events.push(event);
  }
  return events;
}

function call(): FunctionCall {
  return {
    type: 'function_call',
    call_id: 'call_1',
    name: 'lookup',
    arguments: '{"b":2,"a":1}',
  };
}

describe('runtime', () => {
  test('runs tool calls and sends their outputs into the next turn', async () => {
    const requests: ResponseCreateParams[] = [];
    const value = client(params => {
      requests.push(structuredClone(params));
      return requests.length === 1
        ? callResponse()
        : textResponse('done');
    });
    const tool: Tool = {
      name: 'echo',
      description: 'Echo a value',
      parameters: { type: 'object' },
      async execute(args) {
        return JSON.stringify(args);
      },
    };
    const run = createRun(value, { tools: [tool] });

    const result = await run.execute();
    const events = await collect(run.stream);

    expect(result).toMatchObject({
      stopReason: 'completed',
      turns: 2,
    });
    expect(events.map(event => event.type)).toEqual([
      'turnStart',
      'textDone',
      'toolStart',
      'toolEnd',
      'contextUsage',
      'turnStart',
      'textDelta',
      'textDone',
      'contextUsage',
      'done',
    ]);
    expect(JSON.stringify(requests[1]?.input)).toContain(
      'function_call_output',
    );
    expect(events.find(event => event.type === 'toolEnd')).toMatchObject({
      durationMs: expect.any(Number),
      info: {
        args: [{ key: 'value', value: 'hello' }],
        facts: [],
        bytes: 17,
      },
    });
    expect(events.map(event => event.type))
      .not.toContain('compactionStart');
  });

  test('keeps tool display diffs out of model context', async () => {
    const requests: ResponseCreateParams[] = [];
    const value = client(params => {
      requests.push(structuredClone(params));
      return requests.length === 1
        ? callResponse()
        : textResponse('done');
    });
    const tool: Tool = {
      name: 'echo',
      description: 'Edit a value',
      parameters: { type: 'object' },
      display: {
        facts() {
          return ['+1 -0'];
        },
        diff({ details }) {
          return (details as { diff?: ToolDiff }).diff;
        },
      },
      async execute() {
        return {
          output: 'Edited file: 1 replacement (line 1).',
          details: {
            diff: {
              lines: [{
                kind: 'added' as const,
                newLine: 1,
                text: 'display-only code',
              }],
              truncated: false,
            },
          },
        };
      },
    };
    const run = createRun(value, { tools: [tool] });

    await run.execute();
    const events = await collect(run.stream);
    const context = JSON.stringify(requests[1]?.input);

    expect(context).toContain('Edited file: 1 replacement');
    expect(context).not.toContain('+1 -0');
    expect(context).not.toContain('display-only code');
    expect(context).not.toContain('"kind":"added"');
    expect(events.find(event => event.type === 'toolEnd')).toMatchObject({
      info: {
        facts: ['+1 -0'],
        diff: {
          lines: [{
            kind: 'added',
            newLine: 1,
            text: 'display-only code',
          }],
        },
      },
    });
  });

  test('stops repeated tool loops and asks for a final summary', async () => {
    const requests: ResponseCreateParams[] = [];
    const value = client(params => {
      requests.push(structuredClone(params));
      return requests.at(-1)?.tool_choice === 'none'
        ? textResponse('stopped')
        : callResponse();
    });
    const tool: Tool = {
      name: 'echo',
      description: 'Echo a value',
      parameters: { type: 'object' },
      async execute() {
        return 'same';
      },
    };
    const run = createRun(value, { tools: [tool] });

    const result = await run.execute();

    expect(result.stopReason).toBe('stalled');
    expect(result.turns).toBe(5);
    expect(requests.at(-1)?.tool_choice).toBe('none');
  });

  test('does not request a model after the run is cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    let requests = 0;
    const run = createRun(client(() => {
      requests += 1;
      return textResponse('unexpected');
    }), {
      signal: controller.signal,
    });

    const result = await run.execute();

    expect(result.stopReason).toBe('cancelled');
    expect(requests).toBe(0);
  });

  test('records usage and request metadata for completed responses', async () => {
    const history = new History();
    const usage = {
      input_tokens: 24,
      output_tokens: 6,
      total_tokens: 30,
    };
    const run = createRun(client(() => ({
      ...textResponse('done'),
      usage,
    })), {
      history,
    });

    await run.execute();
    const events = await collect(run.stream);

    expect(history.getHistory()).toMatchObject([{
      type: 'response',
      usage,
      request: {
        model: 'test-model',
        endpoint: 'https://example.test/responses',
        contextStart: 0,
        hasExtraInput: false,
        signature: expect.any(String),
      },
    }]);
    expect(events.filter(event => event.type === 'contextUsage'))
      .toEqual([{ type: 'contextUsage', tokens: 30 }]);
  });

  test('estimates final context when response usage is absent', async () => {
    const run = createRun(client(() => (
      textResponse('x'.repeat(3_000))
    )));

    await run.execute();
    const events = await collect(run.stream);
    const contexts = events.filter(event => (
      event.type === 'contextUsage'
    ));

    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.tokens).toBeGreaterThan(1_000);
  });

  test('cancels promptly while configuration resolution is pending', async () => {
    let started = false;
    const run = new Run(new History(), {
      streaming: true,
      resolveRunConfig: () => {
        started = true;
        return new Promise<RunConfigSnapshot>(() => {});
      },
    });
    const execution = run.execute();
    await waitFor(() => started);

    run.cancel();

    const result = await execution;
    const events = await collect(run.stream);
    expect(result).toMatchObject({
      stopReason: 'cancelled',
      turns: 0,
    });
    expect(events.at(-1)).toMatchObject({
      type: 'done',
      result: {
        stopReason: 'cancelled',
      },
    });
  });

  test('cancels promptly after an SSE connection stalls', async () => {
    let connected = false;
    let cancelled = false;
    const client = createClient({
      apiKey: 'test-key',
      baseURL: 'https://example.test',
      adapter,
      fetch: async () => {
        connected = true;
        return new Response(new ReadableStream<Uint8Array>({
          cancel() {
            cancelled = true;
          },
        }), {
          headers: {
            'Content-Type': 'text/event-stream',
          },
        });
      },
    });
    const run = createRun(client);
    const execution = run.execute();
    await waitFor(() => connected);
    await new Promise(resolve => setTimeout(resolve, 0));

    run.cancel();

    const result = await within(execution);
    const events = await collect(run.stream);
    expect(result.stopReason).toBe('cancelled');
    expect(cancelled).toBe(true);
    expect(events.at(-1)).toMatchObject({
      type: 'done',
      result: {
        stopReason: 'cancelled',
      },
    });
  });

  test('interrupts an active run when a newer message is queued', async () => {
    const pending: {
      options: Parameters<ResponsesClient['create']>[1];
      resolve: (value: ResponsesResponse) => void;
    }[] = [];
    const value: ResponsesClient = {
      endpoint: 'https://example.test/responses',
      create(_params, options) {
        return new Promise((resolve, reject) => {
          const item = { options, resolve };
          pending.push(item);
          options?.signal?.addEventListener('abort', () => {
            const index = pending.indexOf(item);
            if (index >= 0) {
              pending.splice(index, 1);
            }
            reject(options.signal?.reason);
          }, { once: true });
        });
      },
      async stream() {
        throw new Error('stream is not used');
      },
    };
    const config: RunConfigSnapshot = {
      model: model(value),
      instructions: 'Be concise',
      tools: [],
    };
    const session = new Session({
      id: 1,
      resolveRunConfig: () => config,
    });
    const first = session.run('first');
    await waitFor(() => pending.length === 1);
    const second = session.run('second');
    await waitFor(() => pending.length === 1);
    pending[0]?.resolve(textResponse('second'));

    expect((await first).stopReason).toBe('interrupted');
    expect((await second).stopReason).toBe('completed');
  });

  test('Health normalizes argument key order', () => {
    const health = new Health();
    health.record(call(), 'same');
    health.endTurn();
    for (let turn = 0; turn < 3; turn += 1) {
      health.record({
        ...call(),
        arguments: '{"a":1,"b":2}',
      }, 'same');
      expect(health.endTurn()).toBe(turn === 2);
    }
  });
});

describe('Agent', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = undefined;
    }
  });

  test('owns App settings, Session IDs, and Run IDs', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-agent-'));
    const catalog: Model[] = [{
      id: 'test-model',
      name: 'Test Model',
      providerId: 'test',
      contextWindow: 128_000,
      reasoningEfforts: ['low', 'high'],
      params: { max_output_tokens: 1_024 },
      compaction: testCompaction,
    }];
    const settings = new SettingsStore(root, catalog);
    await settings.load();
    await settings.setApiKey('test', 'test-key');
    const value = client(() => textResponse('reply'));
    const agent = new Agent({
      cwd: root,
      settings,
      prompts: new PromptStore(join(root, 'prompts')),
      models: catalog,
      clients: {
        async getModel() {
          return model(value);
        },
      },
    });

    const first = agent.runStream('first');
    expect(first).toMatchObject({ sessionId: 1, runId: 1 });
    await collect(first.stream);
    const second = agent.runStream('second');
    expect(second).toMatchObject({ sessionId: 1, runId: 2 });
    await collect(second.stream);
    expect(agent.newSession()).toBe(1);

    const third = agent.runStream('third');
    expect(third).toMatchObject({ sessionId: 2, runId: 3 });
    await collect(third.stream);
    agent.dispose();
  });

  test('resolves enabled, unavailable tools, and Prompt instructions', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-agent-config-'));
    const catalog: Model[] = [{
      id: 'test-model',
      name: 'Test Model',
      providerId: 'test',
      contextWindow: 128_000,
      reasoningEfforts: ['low', 'high'],
      params: { max_output_tokens: 1_024 },
      compaction: testCompaction,
    }];
    const settings = new SettingsStore(root, catalog);
    const prompts = new PromptStore(join(root, 'prompts'));
    await settings.load();
    await settings.setApiKey('test', 'test-key');
    await prompts.create('review', 'Review the code');
    await settings.setPrompt('review');
    await settings.setToolEnabled('echo', false);
    const requests: ResponseCreateParams[] = [];
    const value = client(params => {
      requests.push(structuredClone(params));
      return textResponse('reply');
    });
    const tool: Tool = {
      name: 'echo',
      description: 'Echo',
      parameters: { type: 'object' },
      async execute() {
        return 'ok';
      },
    };
    const agent = new Agent({
      settings,
      prompts,
      models: catalog,
      tools: [tool],
      clients: {
        async getModel() {
          return model(value);
        },
      },
    });

    await collect(agent.runStream('hello').stream);

    expect(requests[0]).toMatchObject({
      instructions: 'Review the code',
      tools: [],
    });

    await settings.setToolEnabled('echo', true);
    agent.setUnavailableTools(['echo']);
    await collect(agent.runStream('still unavailable').stream);
    expect(requests[1]).toMatchObject({ tools: [] });

    agent.setUnavailableTools([]);
    await collect(agent.runStream('available').stream);
    expect(requests[2]?.tools?.map(tool => tool.name)).toEqual(['echo']);
    agent.dispose();
  });

  test('uses the default instructions when no Prompt is selected', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-agent-default-'));
    const catalog: Model[] = [{
      id: 'test-model',
      name: 'Test Model',
      providerId: 'test',
      contextWindow: 128_000,
      reasoningEfforts: ['low', 'high'],
      params: { max_output_tokens: 1_024 },
      compaction: testCompaction,
    }];
    const settings = new SettingsStore(root, catalog);
    await settings.load();
    await settings.setApiKey('test', 'test-key');
    const requests: ResponseCreateParams[] = [];
    const value = client(params => {
      requests.push(structuredClone(params));
      return textResponse('reply');
    });
    const agent = new Agent({
      settings,
      prompts: new PromptStore(join(root, 'prompts')),
      models: catalog,
      clients: {
        async getModel() {
          return model(value);
        },
      },
    });

    await collect(agent.runStream('hello').stream);

    expect(requests[0]?.instructions).toBe(DEFAULT_PROMPT);
    agent.dispose();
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

async function within<T>(
  action: Promise<T>,
  timeout = 250,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      action,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Run cancellation timed out'));
        }, timeout);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
