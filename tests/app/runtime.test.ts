import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from '@/app/app.ts';
import type {
  ResponsesClient,
  ResponseStreamEvent,
} from '@/model/api/responses/types.ts';
import { observe } from '../helpers/ui.ts';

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
          return {
            id,
            name: 'DeepSeek Flash',
            providerId: 'deepseek',
            api: 'responses',
            client: client(),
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
        },
      },
    });
    const ui = observe(app);
    await app.start();
    await app.setApiKey('deepseek', 'test-key');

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
