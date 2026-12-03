import { describe, expect, test } from 'bun:test';
import { Session } from '@/session/session.ts';
import type {
  ResponsesClient,
  ResponsesResponse,
  ResponseCreateParams,
} from '@/model/api/responses/types.ts';
import type {
  AgentModel,
  CompactionConfig,
  Model,
} from '@/model/types.ts';
import type { AgentEvent, RunConfigSnapshot } from '@/run/types.ts';

const testCompaction: CompactionConfig = {
  inputLimitRatio: 0.05,
  triggerRatio: 0.9,
  keepRecentMinRatio: 0.03,
  keepRecentTargetRatio: 0.05,
  summaryMaxTokens: 8_192,
  safetyMarginTokens: 4_096,
};

const model: Model = {
  id: 'test-model',
  name: 'Test Model',
  providerId: 'test',
  contextWindow: 128_000,
  reasoningEfforts: ['high'],
  params: { max_output_tokens: 1_024 },
  compaction: testCompaction,
};

function response(text: string): ResponsesResponse {
  return {
    id: 'response',
    status: 'completed',
    output: [{
      type: 'message',
      id: 'message',
      role: 'assistant',
      content: [{ type: 'output_text', text }],
    }],
  };
}

function client(requests: ResponseCreateParams[] = []): ResponsesClient {
  return {
    endpoint: 'https://example.test/responses',
    async create(params) {
      requests.push(structuredClone(params));
      return response('reply');
    },
    async stream(params) {
      requests.push(structuredClone(params));
      return (async function* events() {
        yield {
          type: 'response.completed' as const,
          response: response('reply'),
        };
      })();
    },
  };
}

function config(value: ResponsesClient): RunConfigSnapshot {
  const agentModel: AgentModel = {
    ...model,
    api: 'responses',
    client: value,
    params: structuredClone(model.params),
  };
  return {
    model: agentModel,
    instructions: 'Be concise',
    tools: [],
  };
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

describe('Session', () => {
  test('rejects empty messages without allocating run IDs', () => {
    let allocated = 0;
    const session = new Session({
      resolveRunConfig: () => config(client()),
      allocateRunId: () => {
        allocated += 1;
        return allocated;
      },
    });

    expect(() => session.run('')).toThrow('Message must not be empty');
    expect(() => session.run([])).toThrow('Message must not be empty');
    expect(() => session.run(['valid', ' ']))
      .toThrow('Message must not be empty');
    expect(allocated).toBe(0);
  });

  test('coalesces synchronously queued messages into the latest run', async () => {
    const requests: ResponseCreateParams[] = [];
    const session = new Session({
      resolveRunConfig: () => config(client(requests)),
    });

    const first = session.submitStream('first');
    const second = session.submitStream(['second', 'third']);
    const [firstEvents, secondEvents] = await Promise.all([
      collect(first.stream),
      collect(second.stream),
    ]);

    expect(first.runId).toBe(1);
    expect(second.runId).toBe(2);
    expect(firstEvents.at(-1)).toMatchObject({
      type: 'done',
      result: { stopReason: 'interrupted', turns: 0 },
    });
    expect(secondEvents.at(-1)).toMatchObject({
      type: 'done',
      result: { stopReason: 'completed', turns: 1 },
    });
    expect(requests[0]?.input).toMatchObject([
      { role: 'user', content: 'first' },
      { role: 'user', content: 'second' },
      { role: 'user', content: 'third' },
    ]);
  });

  test('cancels an active run while configuration is pending', async () => {
    let started = false;
    const session = new Session({
      resolveRunConfig: () => {
        started = true;
        return new Promise<RunConfigSnapshot>(() => {});
      },
    });
    const result = session.run('hello');
    await waitFor(() => started);

    session.cancel();

    expect(await result).toMatchObject({
      stopReason: 'cancelled',
      turns: 0,
    });
  });

  test('reports model failures as run errors', async () => {
    const failing: ResponsesClient = {
      endpoint: 'https://example.test/responses',
      async create() {
        throw new Error('provider unavailable');
      },
      async stream() {
        throw new Error('provider unavailable');
      },
    };
    const session = new Session({
      resolveRunConfig: () => config(failing),
    });

    const result = await session.run('hello');

    expect(result).toMatchObject({
      stopReason: 'error',
      turns: 1,
      error: new Error('provider unavailable'),
    });
  });

  test('supports run and runStream without explicit run IDs', async () => {
    const requests: ResponseCreateParams[] = [];
    const session = new Session({
      resolveRunConfig: () => config(client(requests)),
    });

    const events = await collect(session.runStream('streamed'));
    const result = await session.run('completed');

    expect(events.filter(event => event.type === 'contextUsage'))
      .toHaveLength(1);
    expect(events.find(event => event.type === 'contextUsage'))
      .toMatchObject({ tokens: expect.any(Number) });
    expect(events.at(-1)).toMatchObject({
      type: 'done',
      result: { stopReason: 'completed', turns: 1 },
    });
    expect(result.stopReason).toBe('completed');
    expect(requests).toHaveLength(2);
  });

  test('cancels every queued run before the drain starts', async () => {
    const requests: ResponseCreateParams[] = [];
    const session = new Session({
      resolveRunConfig: () => config(client(requests)),
    });
    const first = session.submitStream('first');
    const second = session.submitStream('second');

    session.cancel();
    const [firstEvents, secondEvents] = await Promise.all([
      collect(first.stream),
      collect(second.stream),
    ]);

    expect(firstEvents.at(-1)).toMatchObject({
      type: 'done',
      result: { stopReason: 'cancelled', turns: 0 },
    });
    expect(secondEvents.at(-1)).toMatchObject({
      type: 'done',
      result: { stopReason: 'cancelled', turns: 0 },
    });
    expect(requests).toHaveLength(0);
  });

  test('honors an external abort signal supplied to a run', async () => {
    let started = false;
    const controller = new AbortController();
    const session = new Session({
      resolveRunConfig: () => {
        started = true;
        return new Promise<RunConfigSnapshot>(() => {});
      },
    });

    const result = session.run('hello', {
      signal: controller.signal,
    });
    await waitFor(() => started);
    controller.abort();

    expect(await result).toMatchObject({
      stopReason: 'cancelled',
      turns: 0,
    });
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
