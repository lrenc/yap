import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClientFactory } from '@/agent/clients.ts';
import { models } from '@/model/models.ts';
import { SettingsStore } from '@/settings/store.ts';
import type { Model } from '@/model/types.ts';

describe('ClientFactory', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = undefined;
    }
  });

  test('builds isolated model snapshots and caches clients by API key', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-clients-'));
    const settings = new SettingsStore(root);
    await settings.load();
    await settings.setApiKey('deepseek', 'first-key');
    const factory = new ClientFactory(settings, models);

    const first = await factory.getModel('deepseek-flash');
    const second = await factory.getModel('deepseek-flash');

    expect(first.client).toBe(second.client);
    expect(first.params).toEqual(models[0]!.params);
    expect(first.params).not.toBe(second.params);
    expect(first.compaction).toEqual(models[0]!.compaction);
    expect(first.compaction).not.toBe(second.compaction);
    expect(first.reasoningEfforts).not.toBe(second.reasoningEfforts);

    await settings.setApiKey('deepseek', 'second-key');
    const third = await factory.getModel('deepseek-flash');

    expect(third.client).not.toBe(first.client);
    expect(third.client.endpoint).toBe(
      'https://api.deepseek.com/responses',
    );
  });

  test('rejects unknown models and providers', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-clients-errors-'));
    const settings = new SettingsStore(root);
    await settings.load();
    const factory = new ClientFactory(settings, models);

    await expect(factory.getModel('missing'))
      .rejects.toThrow('Unknown model');
    await expect(factory.getClient('missing'))
      .rejects.toThrow('Unknown provider');
  });

  test('requires an API key and invalidates a removed client', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-clients-key-'));
    const settings = new SettingsStore(root);
    await settings.load();
    await settings.setApiKey('deepseek', 'test-key');
    const factory = new ClientFactory(settings, models);

    await factory.getClient('deepseek');
    await settings.clearApiKey('deepseek');

    await expect(factory.getClient('deepseek'))
      .rejects.toThrow('Missing API Key for DeepSeek');
  });

  test('reports a model whose provider is not registered', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-clients-provider-'));
    const model: Model = {
      id: 'orphan',
      name: 'Orphan',
      providerId: 'missing',
      contextWindow: 1_000,
      reasoningEfforts: [],
      params: { max_output_tokens: 100 },
      compaction: {
        inputLimitRatio: 0.05,
        triggerRatio: 0.9,
        keepRecentMinRatio: 0.03,
        keepRecentTargetRatio: 0.05,
        summaryMaxTokens: 8_192,
        safetyMarginTokens: 4_096,
      },
    };
    const settings = new SettingsStore(root, [model]);
    await settings.load();
    const factory = new ClientFactory(settings, [model]);

    await expect(factory.getModel('orphan'))
      .rejects.toThrow('Unknown provider');
  });
});
