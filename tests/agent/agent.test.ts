import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Agent } from '@/agent/agent.ts';
import { DEFAULT_PROMPT } from '@/prompt/default.ts';
import { PromptStore } from '@/prompt/store.ts';
import { SettingsStore } from '@/settings/store.ts';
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
import type { Tool } from '@/tools/types.ts';

const testCompaction: CompactionConfig = {
  inputLimitRatio: 0.05,
  triggerRatio: 0.9,
  keepRecentMinRatio: 0.03,
  keepRecentTargetRatio: 0.05,
  summaryMaxTokens: 8_192,
  safetyMarginTokens: 4_096,
};

const catalog: Model[] = [{
  id: 'test-model',
  name: 'Test Model',
  providerId: 'test',
  contextWindow: 128_000,
  reasoningEfforts: ['low', 'high'],
  params: { max_output_tokens: 1_024 },
  compaction: testCompaction,
}];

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

function createClient(
  requests: ResponseCreateParams[] = [],
): ResponsesClient {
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

function agentModel(client: ResponsesClient): AgentModel {
  return {
    ...catalog[0]!,
    api: 'responses',
    client,
    params: structuredClone(catalog[0]!.params),
  };
}

async function collect(stream: AsyncIterable<unknown>): Promise<void> {
  for await (const _event of stream) {
    // Consume the run so the Session can finish.
  }
}

describe('Agent', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = undefined;
    }
  });

  test('admits only a known model with a configured API key', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-agent-admit-'));
    const settings = new SettingsStore(root, catalog);
    await settings.load();
    const client = createClient();
    const agent = new Agent({
      settings,
      models: catalog,
      clients: {
        async getModel() {
          return agentModel(client);
        },
      },
    });
    const context = {
      input: 'hello',
      signal: new AbortController().signal,
    };

    expect(await agent.admit(context)).toEqual({
      type: 'blocked',
      block: {
        type: 'missingApiKey',
        message: 'waiting for API key',
      },
    });

    await settings.setApiKey('test', 'secret');
    expect(await agent.admit(context)).toEqual({ type: 'ready' });

    const unknown = new Agent({
      settings,
      models: [],
      clients: {
        async getModel() {
          throw new Error('not reached');
        },
      },
    });
    expect(await unknown.admit(context)).toMatchObject({
      type: 'rejected',
      error: expect.any(Error),
    });
  });

  test('rejects admission after disposal and before settings load', async () => {
    const unloaded = new Agent({
      models: catalog,
      clients: {
        async getModel() {
          throw new Error('not reached');
        },
      },
    });
    expect(await unloaded.admit({
      input: 'hello',
      signal: new AbortController().signal,
    })).toMatchObject({
      type: 'rejected',
      error: expect.any(Error),
    });

    const controller = new AbortController();
    controller.abort();
    await expect(unloaded.admit({
      input: 'hello',
      signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });

    unloaded.dispose();
    unloaded.dispose();
    unloaded.cancel();
    expect(() => unloaded.runStream('hello'))
      .toThrow('Agent has been disposed');
    expect(() => unloaded.newSession())
      .toThrow('Agent has been disposed');
  });

  test('validates messages and unique model and tool identities', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-agent-validate-'));
    const settings = new SettingsStore(root, catalog);
    await settings.load();
    const client = createClient();
    const create = (models: readonly Model[], tools: readonly Tool[] = []) => (
      new Agent({
        settings,
        models,
        tools,
        clients: {
          async getModel() {
            return agentModel(client);
          },
        },
      })
    );

    expect(() => create(catalog).runStream('  '))
      .toThrow('Message must not be empty');
    expect(() => create([catalog[0]!, catalog[0]!]))
      .toThrow('Model IDs must be unique');

    const tool: Tool = {
      name: 'echo',
      description: 'Echo',
      parameters: { type: 'object' },
      async execute() {
        return 'ok';
      },
    };
    expect(() => create(catalog, [tool, tool]))
      .toThrow('Tool names must be unique');
  });

  test('warns once about a missing Prompt and continues with defaults', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-agent-prompt-'));
    const settings = new SettingsStore(root, catalog);
    const requests: ResponseCreateParams[] = [];
    const notices: Array<[string, string]> = [];
    await settings.load();
    await settings.setApiKey('test', 'secret');
    await settings.setPrompt('missing');
    const client = createClient(requests);
    const agent = new Agent({
      settings,
      prompts: new PromptStore(join(root, 'prompts')),
      models: catalog,
      clients: {
        async getModel() {
          return agentModel(client);
        },
      },
      onNotice(message, level) {
        notices.push([message, level]);
        throw new Error('observer failure');
      },
    });

    await collect(agent.runStream('first').stream);
    await collect(agent.runStream('second').stream);

    expect(notices).toEqual([[
      'Prompt "missing" is missing; using default.',
      'warning',
    ]]);
    expect(requests.map(request => request.instructions))
      .toEqual([DEFAULT_PROMPT, DEFAULT_PROMPT]);
  });

  test('only overrides reasoning after the user customizes it', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-agent-reasoning-'));
    const settings = new SettingsStore(root, catalog);
    const requests: ResponseCreateParams[] = [];
    await settings.load();
    await settings.setApiKey('test', 'secret');
    const client = createClient(requests);
    const agent = new Agent({
      settings,
      prompts: new PromptStore(join(root, 'prompts')),
      models: catalog,
      clients: {
        async getModel() {
          return agentModel(client);
        },
      },
    });

    await collect(agent.runStream('default').stream);
    await settings.setReasoningEffort('test-model', 'high');
    await collect(agent.runStream('custom').stream);

    expect(requests[0]?.reasoning).toBeUndefined();
    expect(requests[1]?.reasoning).toEqual({ effort: 'high' });
  });

  test('combines persisted and runtime unavailable tools', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-agent-tools-'));
    const settings = new SettingsStore(root, catalog);
    const requests: ResponseCreateParams[] = [];
    await settings.load();
    await settings.setApiKey('test', 'secret');
    await settings.setToolEnabled('persisted', false);
    const createTool = (name: string): Tool => ({
      name,
      description: name,
      parameters: { type: 'object' },
      async execute() {
        return name;
      },
    });
    const client = createClient(requests);
    const agent = new Agent({
      settings,
      models: catalog,
      tools: [
        createTool('persisted'),
        createTool('runtime'),
        createTool('enabled'),
      ],
      clients: {
        async getModel() {
          return agentModel(client);
        },
      },
    });
    agent.setUnavailableTools(['runtime']);

    await collect(agent.runStream('hello').stream);

    expect(requests[0]?.tools?.map(tool => tool.name)).toEqual(['enabled']);
  });
});
