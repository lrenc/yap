import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from '@/app/app.ts';
import { ToolResultStore } from '@/tools/index.ts';
import { observe } from '../helpers/ui.ts';
import type { Tool } from '@/tools/index.ts';

describe('App', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = undefined;
    }
  });

  test('opens command panels and publishes the current state', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    const app = new App({ directory: root });
    const ui = observe(app);
    await app.start();

    expect(app.submit('/config')).toBe(true);
    expect(ui.state.panel).toEqual({ type: 'config' });
    expect(ui.state.settings?.model.id).toBe('deepseek-flash');

    await app.settings.setReasoningEffort('deepseek-flash', 'low');
    expect(ui.state.settings?.reasoningEffort).toBe('low');
  });

  test('replays the current domain state to a late subscriber', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    const app = new App({ directory: root });
    await app.start();

    const ui = observe(app);

    expect(ui.state.ready).toBe(true);
    expect(ui.state.settings?.model.id).toBe('deepseek-flash');
  });

  test('resets the active prompt when that prompt is deleted', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    const app = new App({ directory: root });
    const ui = observe(app);
    await app.start();
    await app.prompts.create('review', 'Review carefully');
    await app.settings.setPrompt('review');

    await app.deletePrompt('review');

    expect(ui.state.settings?.prompt).toBeUndefined();
    expect(await app.prompts.list()).toEqual([]);
  });

  test('publishes settings warnings', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    await fs.writeFile(join(root, 'secrets.json'), '{');
    const app = new App({ directory: root });
    const ui = observe(app);

    await app.start();

    expect(ui.state.feedback.some(item => (
      item.level === 'error'
    ))).toBe(false);
    expect(ui.state.settings?.apiKeyStatuses.deepseek).toBe('error');
    expect(ui.state.feedback.some(item => (
      item.message.includes('Cannot load secrets')
    ))).toBe(true);
  });

  test('uses default tools and stores injected tools defensively', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    const defaults = new App({ directory: root });
    expect(defaults.tools.map(tool => tool.name)).toEqual([
      'read_file',
      'write_file',
      'edit_file',
      'read_directory',
      'search_content',
      'run_command',
    ]);

    const tool: Tool = {
      name: 'custom',
      description: 'Custom tool',
      parameters: {
        type: 'object',
      },
      async execute() {
        return 'ok';
      },
    };
    const tools = [tool];
    const app = new App({ directory: root, tools });

    expect(app.tools).toEqual([tool]);
    expect(app.tools).not.toBe(tools);
  });

  test('warns once at startup about missing tool dependencies', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    const suffix = `${process.pid}-${Date.now()}`;
    const first = `yap-missing-a-${suffix}`;
    const second = `yap-missing-b-${suffix}`;
    const custom: Tool = {
      name: 'custom',
      description: 'Custom tool',
      parameters: {
        type: 'object',
      },
      requirements: [{
        command: first,
        name: 'custom utility',
      }],
      async execute() {
        return 'ok';
      },
    };
    const other: Tool = {
      ...custom,
      name: 'other',
      requirements: [{ command: second }],
    };
    const app = new App({
      directory: root,
      tools: [custom, other],
    });
    const ui = observe(app);

    await app.start();
    await app.start();

    expect(ui.state.toolWarning).toBe(
      `Missing custom utility for custom (disabled); ${second} for other (disabled); install and restart to re-enable.`,
    );
    expect(ui.state.feedback.some(item => (
      item.message.includes('custom utility')
    ))).toBe(false);
    expect(app.unavailableTools).toEqual(['custom', 'other']);
    expect(app.enabledTools).toEqual([]);
    expect(ui.state.settings?.disabledTools).toEqual(new Set());
  });

  test('enables and disables known tools dynamically', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    const app = new App({ directory: root });
    const ui = observe(app);
    await app.start();

    const available = [
      'read_file',
      'write_file',
      'edit_file',
      'read_directory',
      ...(Bun.which('rg') ? ['search_content'] : []),
      'run_command',
    ];
    expect(app.enabledTools.map(tool => tool.name)).toEqual(available);
    await app.setToolEnabled('read_file', false);

    expect(ui.state.settings?.disabledTools).toEqual(new Set(['read_file']));
    expect(app.enabledTools.map(tool => tool.name)).toEqual(
      available.filter(name => name !== 'read_file'),
    );
    await expect(app.setToolEnabled('missing', true))
      .rejects.toThrow('Unknown tool: missing');
    app.submit('/tools');
    expect(ui.state.panel).toEqual({ type: 'tools' });
  });

  test('cleans result artifacts owned by the app', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    const app = new App({ directory: root });
    const artifact = await app.results.save({
      tool: 'read_file',
      content: 'content',
    });

    expect(await app.results.read(artifact.path)).toBe('content');
    await app.cleanup();

    await expect(app.results.read(artifact.path))
      .rejects.toThrow('Tool result store has been disposed');
  });

  test('pauses a command until the user responds to approval', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    await fs.writeFile(
      join(root, 'run.js'),
      "require('node:fs').writeFileSync('ran.txt', 'ok')",
    );
    const app = new App({ cwd: root, directory: root });
    const ui = observe(app);
    await app.start();
    const tool = app.tools.find(item => item.name === 'run_command');
    if (!tool) {
      throw new Error('Expected run_command tool');
    }
    const execution = tool.execute({
      command: 'node run.js',
    }, new AbortController().signal);

    await waitFor(() => ui.state.approval !== null);
    expect(await fs.access(join(root, 'ran.txt')).then(
      () => true,
      () => false,
    )).toBe(false);
    expect(ui.state.approval?.detail).toBe('node run.js');
    expect(app.respondToApproval(
      ui.state.approval?.id ?? -1,
      true,
    )).toBe(true);

    await execution;
    expect(await fs.readFile(join(root, 'ran.txt'), 'utf8')).toBe('ok');
    expect(ui.state.approval).toBeNull();
  });

  test('clears a pending approval when the app is cancelled', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    const app = new App({ cwd: root, directory: root });
    const ui = observe(app);
    await app.start();
    const tool = app.tools.find(item => item.name === 'run_command');
    if (!tool) {
      throw new Error('Expected run_command tool');
    }
    const execution = tool.execute({
      command: 'node missing.js',
    }, new AbortController().signal);

    await waitFor(() => ui.state.approval !== null);
    app.cancel();

    await expect(execution).rejects.toThrow('Command execution denied');
    expect(ui.state.approval).toBeNull();
  });

  test('does not clean an injected result store', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    const results = new ToolResultStore(join(root, 'results'));
    const app = new App({ directory: root, results });
    const artifact = await results.save({
      tool: 'read_file',
      content: 'content',
    });

    await app.cleanup();

    expect(await results.read(artifact.path)).toBe('content');
    await results.cleanup();
  });

  test('retries initialization after a load failure', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    const path = join(root, 'config.json');
    await fs.writeFile(path, '{');
    const app = new App({ directory: root });
    const ui = observe(app);
    await app.start();
    expect(ui.state.feedback.some(item => (
      item.message.includes('Cannot load settings')
    ))).toBe(true);

    await fs.writeFile(path, '{}');
    await app.start();

    expect(ui.state.feedback.some(item => item.level === 'error'))
      .toBe(false);
    expect(ui.state.settings?.model.id).toBe('deepseek-flash');
  });

  test('discards input without repeating startup errors', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    const path = join(root, 'config.json');
    await fs.writeFile(path, '{');
    const app = new App({ directory: root });
    const ui = observe(app);
    expect(await app.start()).toBe(false);

    expect(app.submit('hello')).toBe(false);
    await app.whenIdle();
    expect(app.submit('still broken')).toBe(false);
    await app.whenIdle();

    expect(ui.state.pending).toBe(0);
    expect(ui.state.queuedMessages).toEqual([]);
    expect(ui.state.feedback.filter(item => (
      item.message.includes('Cannot load settings')
    ))).toHaveLength(1);
    expect(ui.state.feedback.some(item => (
      item.message === 'Settings are not loaded'
    ))).toBe(false);
  });

  test('opens every panel and closes it again', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    const app = new App({ directory: root });
    const ui = observe(app);
    await app.start();

    for (const [command, type] of [
      ['/config', 'config'],
      ['/model', 'model'],
      ['/prompt', 'prompt'],
      ['/tools', 'tools'],
    ] as const) {
      expect(app.submit(command)).toBe(true);
      expect(ui.state.panel?.type).toBe(type);
      app.close();
      expect(ui.state.panel).toBeNull();
    }
  });

  test('ignores empty input and cancels queued work and open panels', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    const app = new App({ directory: root });
    const ui = observe(app);
    await app.start();

    expect(app.submit('   ')).toBe(false);
    app.submit('/model');
    expect(ui.state.panel?.type).toBe('model');
    app.submit('queued while panel is open');
    expect(app.pendingCount).toBe(1);

    app.cancel();

    expect(app.pendingCount).toBe(0);
    expect(ui.state.panel).toBeNull();
    expect(ui.state.queuedMessages).toEqual([]);
  });

  test('keeps the active Prompt when deleting another Prompt', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-app-'));
    const app = new App({ directory: root });
    const ui = observe(app);
    await app.start();
    await app.prompts.create('review', 'review');
    await app.prompts.create('other', 'other');
    await app.settings.setPrompt('review');

    await app.deletePrompt('other');

    expect(ui.state.settings?.prompt).toBe('review');
    expect(await app.prompts.list()).toEqual(['review']);
  });
});

async function waitFor(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 1_000;
  while (!check()) {
    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for approval');
    }
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
