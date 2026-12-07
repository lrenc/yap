import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from '@/settings/store.ts';

describe('settings store', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = undefined;
    }
  });

  test('loads defaults and publishes updates', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-settings-'));
    const store = new SettingsStore(root);
    const states: string[] = [];
    store.subscribe(state => {
      states.push(
        `${state.model.id}:${state.reasoningEffort ?? 'default'}`,
      );
    });

    await store.load();
    await store.setReasoningEffort('deepseek-flash', 'max');
    await store.setModel('deepseek-v4-pro');

    expect(store.state.model.id).toBe('deepseek-v4-pro');
    expect(store.state.reasoningEffort).toBeUndefined();
    expect(states).toEqual([
      'deepseek-flash:default',
      'deepseek-flash:max',
      'deepseek-v4-pro:default',
    ]);
  });

  test('persists model, effort, and API key', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-settings-'));
    const store = new SettingsStore(root);
    await store.load();
    await store.setModel('glm-5.4');
    await store.setReasoningEffort('glm-5.4', 'low');
    await store.setApiKey('zhipu', ' test-key ');

    const next = new SettingsStore(root);
    await next.load();

    expect(next.state.model.id).toBe('glm-5.4');
    expect(next.state.reasoningEffort).toBe('low');
    expect(next.state.apiKeyStatuses.zhipu).toBe('configured');
    expect(next.getApiKey('zhipu')).toBe('test-key');
    expect((await fs.stat(join(root, 'config.json'))).mode & 0o777)
      .toBe(0o600);
    expect((await fs.stat(join(root, 'secrets.json'))).mode & 0o777)
      .toBe(0o600);
  });

  test('clears an API key', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-settings-'));
    const store = new SettingsStore(root);
    await store.load();
    await store.setApiKey('deepseek', 'test-key');

    await store.clearApiKey('deepseek');

    expect(store.getApiKey('deepseek')).toBeUndefined();
    expect(store.state.apiKeyStatuses.deepseek).toBe('missing');
  });

  test('persists enabled and disabled tools', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-settings-'));
    const store = new SettingsStore(root);
    await store.load();

    await store.setToolEnabled('read_directory', false);
    await store.setToolEnabled('read_file', false);
    await store.setToolEnabled('read_directory', true);

    expect(store.state.disabledTools).toEqual(['read_file']);
    const next = new SettingsStore(root);
    await next.load();
    expect(next.state.disabledTools).toEqual(['read_file']);
  });

  test('requires loading before exposes state or mutations', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-settings-'));
    const store = new SettingsStore(root);

    expect(() => store.state).toThrow('Settings are not loaded');
    expect(() => store.getApiKey('deepseek'))
      .toThrow('Settings are not loaded');
    await expect(store.setModel('deepseek-flash'))
      .rejects.toThrow('Settings are not loaded');
    await expect(store.setReasoningEffort('deepseek-flash', 'high'))
      .rejects.toThrow('Settings are not loaded');
    await expect(store.setPrompt('review'))
      .rejects.toThrow('Settings are not loaded');
    await expect(store.setToolEnabled('read_file', false))
      .rejects.toThrow('Settings are not loaded');
    await expect(store.setApiKey('deepseek', 'key'))
      .rejects.toThrow('Settings are not loaded');
    await expect(store.clearApiKey('deepseek'))
      .rejects.toThrow('Settings are not loaded');
  });

  test('rejects unknown and invalid setting values', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-settings-'));
    const store = new SettingsStore(root);
    await store.load();

    await expect(store.setModel('missing'))
      .rejects.toThrow('Unknown model: missing');
    await expect(store.setReasoningEffort('missing', 'high'))
      .rejects.toThrow('Unknown model: missing');
    await expect(store.setReasoningEffort('deepseek-flash', 'invalid'))
      .rejects.toThrow('Unsupported reasoning effort: invalid');
    await expect(store.setPrompt('../bad'))
      .rejects.toThrow('Invalid prompt name');
    await expect(store.setToolEnabled('  ', false))
      .rejects.toThrow('Tool name must not be empty');
    await expect(store.setApiKey('missing', 'key'))
      .rejects.toThrow('Unknown provider: missing');
    await expect(store.setApiKey('deepseek', ' '))
      .rejects.toThrow('API key must not be empty');
    await expect(store.clearApiKey('missing'))
      .rejects.toThrow('Unknown provider: missing');
  });

  test('reports malformed configuration and keeps corrupted secrets degraded', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-settings-'));
    const configPath = join(root, 'config.json');
    const secretPath = join(root, 'secrets.json');
    await fs.writeFile(configPath, '{');

    const store = new SettingsStore(root);
    await expect(store.load())
      .rejects.toThrow(`Cannot load settings ${configPath}`);

    await fs.writeFile(configPath, '{}');
    await fs.writeFile(secretPath, '{');
    await store.load();

    expect(store.state.apiKeyStatuses.deepseek).toBe('error');
    expect(store.warnings).toContain(`Cannot load secrets ${secretPath}`);
    expect(store.getApiKey('deepseek')).toBeUndefined();

    await store.setApiKey('deepseek', ' repaired-key ');
    expect(store.state.apiKeyStatuses.deepseek).toBe('configured');
    expect(store.getApiKey('deepseek')).toBe('repaired-key');
    expect(store.warnings).not.toContain(
      `Cannot load secrets ${secretPath}`,
    );
  });

  test('stops publishing after a listener unsubscribes', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-settings-'));
    const store = new SettingsStore(root);
    await store.load();
    const states: string[] = [];
    const unsubscribe = store.subscribe(state => {
      states.push(state.model.id);
    });

    await store.setModel('deepseek-v4-pro');
    unsubscribe();
    await store.setModel('glm-5.4');

    expect(states).toEqual(['deepseek-v4-pro']);
  });
});
