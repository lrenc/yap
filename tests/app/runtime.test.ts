import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from '@/app/app.ts';
import { observe } from '../helpers/ui.ts';
import type { ResponsesClient, ResponseStreamEvent } from '@/model/api/responses/types.ts';
import type { AgentModel } from '@/model/types.ts';

function client(): ResponsesClient {
  return {
    endpoint: 'https://example.test/responses',
    async create() {
      return response('reply');
    },
    async stream(): Promise<AsyncGenerator<ResponseStreamEvent>> {
      return (async function* events(): AsyncGenerator<ResponseStreamEvent> {
        yield {
          type: 'response.output_text.delta',
          item_id: 'message_1',
          output_index: 0,
          delta: 'reply',
        };
        yield {
          type: 'response.completed',
          response: response('reply'),
        };
      })();
    },
  };
}

function response(text: string) {
  return {
    id: 'response_1',
    status: 'completed' as const,
    output: [{
      type: 'message' as const,
      id: 'message_1',
      role: 'assistant' as const,
      content: [{ type: 'output_text' as const, text }],
    }],
  };
}

function model(id: string, value: ResponsesClient): AgentModel {
  return {
    id,
    name: 'DeepSeek Flash',
    providerId: 'deepseek',
    api: 'responses',
    client: value,
    contextWindow: 1_000_000,
    reasoningEfforts: ['none', 'low', 'high', 'max'],
    params: { max_output_tokens: 1_024 },
    compaction: {
      inputLimitRatio: 0.05,
      triggerRatio: 0.9,
      keepRecentMinRatio: 0.03,
      keepRecentTargetRatio: 0.05,
      summaryMaxTokens: 8_192,
      safetyMarginTokens: 4_096,
    },
  };
}

function commandClient(): ResponsesClient {
  let requests = 0;
  const next = () => {
    requests += 1;
    return requests === 1
      ? {
        id: 'response_command',
        status: 'completed' as const,
        output: [{
          type: 'function_call' as const,
          id: 'command_item',
          call_id: 'command_call',
          name: 'run_command',
          arguments: JSON.stringify({
            command: 'node command.js',
          }),
        }],
      }
      : response('finished');
  };
  return {
    endpoint: 'https://example.test/responses',
    async create() {
      return next();
    },
    async stream(): Promise<AsyncGenerator<ResponseStreamEvent>> {
      const value = next();
      return (async function* events(): AsyncGenerator<ResponseStreamEvent> {
        yield {
          type: 'response.completed',
          response: value,
        };
      })();
    },
  };
}

function recordingCommandClient(
  requests: unknown[],
): ResponsesClient {
  const client = commandClient();
  return {
    endpoint: client.endpoint,
    create(params, options) {
      requests.push(structuredClone(params));
      return client.create(params, options);
    },
    stream(params, options) {
      requests.push(structuredClone(params));
      return client.stream(params, options);
    },
  };
}

describe('App runtime', () => {
  let app: App | undefined;
  let root: string | undefined;

  afterEach(async () => {
    app?.dispose();
    app = undefined;
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = undefined;
    }
  });

  test('passes admitted messages through Agent to chat events', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-runtime-'));
    app = new App({
      directory: root,
      clients: {
        async getModel(id) {
          return model(id, client());
        },
      },
    });
    const ui = observe(app);
    await app.start();
    await app.settings.setApiKey('deepseek', 'test-key');

    app.submit('hello');
    await app.whenIdle();

    expect(ui.state.chat.completed).toMatchObject([
      {
        id: 'user:1:1',
        type: 'user',
        content: 'hello',
        status: 'completed',
      },
      {
        id: 'assistant:1:1:1',
        type: 'assistant',
        content: 'reply',
      },
    ]);

    app.submit('/new');
    await app.whenIdle();
    expect(ui.state.chat).toEqual({
      completed: [],
      active: null,
      activity: null,
    });

    app.submit('after new');
    await app.whenIdle();

    expect(ui.state.chat.completed.find(item => (
      item.type === 'user' && item.content === 'after new'
    ))).toMatchObject({
      id: 'user:2:2',
      content: 'after new',
    });
  });

  test('retries a failed startup when the next message is submitted', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-runtime-retry-'));
    const configPath = join(root, 'config.json');
    await fs.writeFile(configPath, '{');
    app = new App({
      directory: root,
      clients: {
        async getModel(id) {
          return model(id, client());
        },
      },
    });
    const ui = observe(app);
    expect(await app.start()).toBe(false);

    await fs.writeFile(configPath, '{}');
    await fs.writeFile(
      join(root, 'secrets.json'),
      JSON.stringify({
        version: 1,
        providers: {
          deepseek: { apiKey: 'test-key' },
        },
      }),
    );
    app.submit('hello after repair');
    await app.whenIdle();

    expect(ui.state.feedback.filter(item => item.level === 'error'))
      .toEqual([]);
    expect(ui.state.chat.completed).toMatchObject([
      {
        type: 'user',
        content: 'hello after repair',
        status: 'completed',
      },
      {
        type: 'assistant',
        content: 'reply',
      },
    ]);
  });

  test('lets commands run while a message is blocked by admission', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-blocked-'));
    app = new App({
      directory: root,
      admitRun: () => ({
        type: 'blocked',
        block: {
          type: 'other',
          message: 'waiting',
        },
      }),
    });
    const ui = observe(app);
    await app.start();

    app.submit('hello');
    app.submit('/config');

    await waitFor(() => (
      ui.state.panel?.type === 'config'
    ));
    expect(app.pendingCount).toBe(1);
    expect(ui.state.queuedMessages).toMatchObject([
      { content: 'hello' },
    ]);
  });

  test('waits for approval before running a requested command', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-command-approval-'));
    await fs.writeFile(
      join(root, 'command.js'),
      "require('node:fs').writeFileSync('approved.txt', 'approved')",
    );
    app = new App({
      cwd: root,
      directory: root,
      clients: {
        async getModel(id) {
          return model(id, commandClient());
        },
      },
    });
    const ui = observe(app);
    await app.start();
    await app.settings.setApiKey('deepseek', 'test-key');

    app.submit('run the command');
    await waitFor(() => ui.state.approval !== null);

    expect(ui.state.approval?.detail).toBe('node command.js');
    await expect(
      fs.access(join(root, 'approved.txt')),
    ).rejects.toThrow();

    expect(app.respondToApproval(
      ui.state.approval?.id ?? -1,
      true,
    )).toBe(true);
    await app.whenIdle();

    expect(await fs.readFile(join(root, 'approved.txt'), 'utf8'))
      .toBe('approved');
    expect(ui.state.approval).toBeNull();
    expect(ui.state.chat.completed).toMatchObject([
      {
        type: 'user',
        content: 'run the command',
        status: 'completed',
      },
      {
        type: 'tool',
        name: 'run_command',
        status: 'completed',
      },
      {
        type: 'assistant',
        content: 'finished',
      },
    ]);
  });

  test('sends guidance submitted during approval after approval', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-command-guidance-'));
    await fs.writeFile(
      join(root, 'command.js'),
      "require('node:fs').writeFileSync('approved.txt', 'approved')",
    );
    const requests: unknown[] = [];
    const client = recordingCommandClient(requests);
    app = new App({
      cwd: root,
      directory: root,
      clients: {
        async getModel(id) {
          return model(id, client);
        },
      },
    });
    const ui = observe(app);
    await app.start();
    await app.settings.setApiKey('deepseek', 'test-key');

    app.submit('run the command');
    await waitFor(() => ui.state.approval !== null);
    app.submit('Use a safer command instead');
    await waitFor(() => (
      ui.state.pending === 1
      && ui.state.queuedMessages.some(message => (
        message.content === 'Use a safer command instead'
      ))
    ));
    await Bun.sleep(20);
    expect(requests).toHaveLength(1);
    expect(ui.state.queuedMessages).toMatchObject([
      { content: 'Use a safer command instead' },
    ]);

    expect(app.respondToApproval(
      ui.state.approval?.id ?? -1,
      true,
    )).toBe(true);
    await app.whenIdle();

    expect(requests).toHaveLength(2);
    expect(JSON.stringify(requests[1])).toContain(
      'Use a safer command instead',
    );
    expect(ui.state.approval).toBeNull();
    expect(ui.state.chat.completed.map(item => {
      if (item.type === 'user') {
        return `${item.type}:${item.content}:${item.status}`;
      }
      if (item.type === 'tool') {
        return `${item.type}:${item.name}:${item.status}`;
      }
      if (item.type === 'assistant') {
        return `${item.type}:${item.content}`;
      }
      return `${item.type}:${item.message}`;
    })).toEqual([
      'user:run the command:stopped',
      'tool:run_command:completed',
      'user:Use a safer command instead:completed',
      'assistant:finished',
    ]);
    expect(await fs.readFile(join(root, 'approved.txt'), 'utf8'))
      .toBe('approved');
  });
});

async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 1_000;
  while (!condition()) {
    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for state');
    }
    await new Promise(resolve => setTimeout(resolve, 0));
  }
}
