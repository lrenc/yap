import { afterEach, describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render } from 'ink-testing-library';
import { App } from '@/app/app.ts';
import { TextSelection } from '@/cli/selection.ts';
import Terminal from '@/cli/terminal.tsx';
import { ThemeProvider } from '@/cli/theme/index.ts';
import { observe } from '../helpers/ui.ts';
import type { Tool } from '@/tools/index.ts';

describe('Terminal', () => {
  let rendered: ReturnType<typeof render> | null = null;
  let root: string | undefined;

  afterEach(async () => {
    rendered?.unmount();
    rendered = null;
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = undefined;
    }
  });

  test('renders startup content and the main input', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    rendered = render(
      <ThemeProvider>
        <Terminal app={new App({ directory: root })} />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('/ commands · Enter send · Ctrl+C exit');
    expect(frame).not.toContain('Drag text to copy');
    expect(frame).toContain(
      'Context 0.0% · 0 / 1.0M tokens',
    );
    expect(frame).not.toContain('Compactions');
    expect(frame).toContain('› Ask anything...');
    const lines = frame.split('\n');
    const input = lines.findIndex(line => line.includes('› Ask anything...'));
    expect(input).toBeLessThan(lines.length - 5);
  });

  test('places tool warnings in startup and blockers above the input', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    const missing = `yap-missing-${process.pid}-${Date.now()}`;
    const tool: Tool = {
      name: 'custom',
      description: 'Custom tool',
      parameters: { type: 'object' },
      requirements: [{
        command: missing,
        name: 'custom utility',
      }],
      async execute() {
        return 'ok';
      },
    };
    rendered = render(
      <ThemeProvider>
        <Terminal
          app={new App({
            directory: root,
            tools: [tool],
          })}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('custom utility') === true
    ));

    const frame = rendered.lastFrame() ?? '';
    const warning = frame.indexOf('custom utility');
    const blocker = frame.indexOf('API key is not configured');
    const input = frame.indexOf('› Ask anything...');

    expect(warning).toBeGreaterThanOrEqual(0);
    expect(blocker).toBeGreaterThan(warning);
    expect(input).toBeGreaterThan(blocker);
  });

  test('updates the main input value', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    rendered = render(
      <ThemeProvider>
        <Terminal app={new App({ directory: root })} />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));

    rendered.stdin.write('hello');
    await waitForRender();

    expect(rendered.lastFrame()).toContain('› hello');
  });

  test('opens the model panel from a command', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    rendered = render(
      <ThemeProvider>
        <Terminal app={new App({ directory: root })} />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('DeepSeek Flash') === true
    ));

    rendered.stdin.write('/model\r');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Enter select') === true
    ));

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('DeepSeek Pro');
    expect(frame).toContain('GLM-5.4');
    expect(frame).toContain('› DeepSeek Flash  ✓');
    expect(frame).not.toContain('╭');
  });

  test('renders the original command suggestions', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    rendered = render(
      <ThemeProvider>
        <Terminal app={new App({ directory: root })} />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));

    rendered.stdin.write('/');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Start a new chat') === true
    ));

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('› /config  Open configuration settings');
    expect(frame).toContain('  /model  Select a model');
    expect(frame).toContain('  /new  Start a new chat');
    expect(frame).toContain('  /prompt  Manage Prompts');
    expect(frame).toContain('  /tools  Manage tools');
    const lines = frame.split('\n');
    const context = lines.findIndex(line => line.includes('Context 0.0%'));
    const suggestion = lines.findIndex(line => line.includes(
      '› /config  Open configuration settings',
    ));
    expect(suggestion - context).toBe(2);
  });

  test('opens the tools panel from a command', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    rendered = render(
      <ThemeProvider>
        <Terminal app={new App({ directory: root })} />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));

    rendered.stdin.write('/tools\r');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Enter toggle') === true
    ));

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('› read_file  ✓');
    expect(frame).toContain('read_directory  ✓');
  });

  test('opens the config panel with API Key and reasoning fields', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    rendered = render(
      <ThemeProvider>
        <Terminal app={new App({ directory: root })} />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));

    rendered.stdin.write('/config\r');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Reasoning Effort') === true
    ));

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('API Key');
    expect(frame).toContain('not configured');
    expect(frame).toContain('Reasoning Effort');
    expect(frame).toContain('high');
  });

  test('waits for approval before running a command', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    await fs.writeFile(
      join(root, 'run.js'),
      "require('node:fs').writeFileSync('ran.txt', 'ok')",
    );
    const app = new App({ cwd: root, directory: root });
    rendered = render(
      <ThemeProvider>
        <Terminal app={app} />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));
    await app.settings.setApiKey('deepseek', 'test-key');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('API key is not configured') === false
    ));
    const tool = app.tools.find(item => item.name === 'run_command');
    if (!tool) {
      throw new Error('Expected run_command tool');
    }
    const execution = tool.execute({
      command: 'node run.js',
    }, new AbortController().signal);

    await waitFor(() => (
      rendered?.lastFrame()?.includes(
        'node run.js',
      ) === true
    ));
    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain(`node run.js · ${root}`);
    expect(frame).toContain('Would you like to run this command?');
    const lines = frame.split('\n');
    const prompt = lines.findIndex(line => line.includes(
      'Would you like to run this command?',
    ));
    const command = lines.findIndex(line => line.includes('node run.js'));
    expect(command - prompt).toBe(1);
    const option = lines.findIndex(line => line.includes(
      'Allow command execution',
    ));
    expect(option - command).toBeLessThanOrEqual(4);
    expect(frame).toContain('Deny command execution');
    expect(frame).not.toContain('? ›');
    expect(frame).not.toContain('↑/↓ move');
    expect(frame).not.toContain('Esc write a message');
    await waitForRender();
    rendered.stdin.write('\x1b[B');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Deny command execution') === true
    ));
    rendered.stdin.write('\x1b[A');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Allow command execution') === true
    ));
    await waitForRender();
    rendered.stdin.write('\r');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Allow command execution') === false
    ));

    await execution;
    expect(await fs.readFile(join(root, 'ran.txt'), 'utf8')).toBe('ok');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Allow command execution') === false
    ));
  });

  test('keeps the approval heading visible in a short terminal', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    await fs.writeFile(join(root, 'run.js'), '')
    const app = new App({ cwd: root, directory: root });
    rendered = render(
      <ThemeProvider>
        <Terminal app={app} />
      </ThemeProvider>,
    );
    Object.defineProperty(rendered.stdout, 'rows', {
      configurable: true,
      value: 16,
    });
    rendered.stdout.emit('resize');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));
    await app.settings.setApiKey('deepseek', 'test-key');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('API key is not configured') === false
    ));
    const tool = app.tools.find(item => item.name === 'run_command');
    if (!tool) {
      throw new Error('Expected run_command tool');
    }
    const execution = tool.execute({
      command: 'node run.js',
    }, new AbortController().signal);

    await waitFor(() => (
      rendered?.lastFrame()?.includes(`node run.js · ${root}`) === true
    ));
    expect(rendered.lastFrame()).toContain(
      'Would you like to run this command?',
    );
    expect(rendered.lastFrame()).toContain('Allow command execution');
    expect(rendered.lastFrame()).toContain('Deny command execution');
    expect(rendered.lastFrame()).not.toContain('Esc write a message');

    app.cancel();
    await expect(execution).rejects.toThrow('Command execution denied');
  });

  test('requires reviewing the full long command before approval', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    const app = new App({ cwd: root, directory: root });
    rendered = render(
      <ThemeProvider>
        <Terminal app={app} />
      </ThemeProvider>,
    );
    Object.defineProperty(rendered.stdout, 'rows', {
      configurable: true,
      value: 16,
    });
    rendered.stdout.emit('resize');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));
    await app.settings.setApiKey('deepseek', 'test-key');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('API key is not configured') === false
    ));
    const tool = app.tools.find(item => item.name === 'run_command');
    if (!tool) {
      throw new Error('Expected run_command tool');
    }
    const command = `echo ${'x'.repeat(2_000)} FINAL_MARKER`;
    const execution = tool.execute({
      command,
    }, new AbortController().signal);

    await waitFor(() => (
      rendered?.lastFrame()?.includes('Would you like') === true
    ));
    await waitForRender();
    expect(rendered.lastFrame()).not.toContain('FINAL_MARKER');
    expect(rendered.lastFrame()).toContain('Scroll to end to approve');

    await waitForRender();
    rendered.stdin.write('\r');
    await waitForRender();
    expect(rendered.lastFrame()).toContain(
      'Allow command execution  scroll to end to enable',
    );

    rendered.stdin.write('\x1b[1;5F');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('FINAL_MARKER') === true
    ));
    expect(rendered.lastFrame()).not.toContain('scroll to end to enable');

    rendered.stdin.write('\r');
    await execution;
  });

  test('resets approval state for each new request', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    const app = new App({ cwd: root, directory: root });
    const ui = observe(app);
    rendered = render(
      <ThemeProvider>
        <Terminal app={app} />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));
    await app.settings.setApiKey('deepseek', 'test-key');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('API key is not configured') === false
    ));
    const tool = app.tools.find(item => item.name === 'run_command');
    if (!tool) {
      throw new Error('Expected run_command tool');
    }
    const signal = new AbortController().signal;
    const first = tool.execute({
      command: `echo ${'a'.repeat(2_000)} FIRST_END`,
    }, signal).catch(error => error);
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Scroll to end to approve') === true
    ));
    await waitForRender();
    rendered.stdin.write('\x1b[1;5F');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('FIRST_END') === true
    ));
    await waitFor(() => (
      rendered?.lastFrame()?.includes('scroll to end to enable') === false
    ));

    const firstId = ui.state.approval?.id ?? -1;
    expect(app.respondToApproval(firstId, false)).toBe(true);
    expect(await first).toMatchObject({
      message: 'Command execution denied',
    });

    const second = tool.execute({
      command: `echo ${'b'.repeat(2_000)} SECOND_END`,
    }, signal).catch(error => error);
    await waitFor(() => (
      ui.state.approval !== null
      && ui.state.approval.id !== firstId
    ));
    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('Scroll to end to approve');
    expect(frame).toContain(
      'Allow command execution  scroll to end to enable',
    );
    expect(frame).toContain('› Allow command execution');

    app.cancel();
    expect(await second).toMatchObject({
      message: 'Command execution denied',
    });
  });

  test('queues guidance from Escape and restores approval choices', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    const app = new App({
      cwd: root,
      directory: root,
      admitRun: () => ({
        type: 'blocked',
        block: {
          type: 'queued',
          message: 'message queued',
        },
      }),
    });
    const ui = observe(app);
    rendered = render(
      <ThemeProvider>
        <Terminal app={app} />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));
    await app.settings.setApiKey('deepseek', 'test-key');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('API key is not configured') === false
    ));
    const tool = app.tools.find(item => item.name === 'run_command');
    if (!tool) {
      throw new Error('Expected run_command tool');
    }
    const execution = tool.execute({
      command: 'node missing.js',
    }, new AbortController().signal);
    const settled = execution.catch(error => error);

    await waitFor(() => (
      rendered?.lastFrame()?.includes('Allow command execution') === true
    ));
    await waitForRender();
    rendered.stdin.write('\x1b');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));

    rendered.stdin.write('Please use a safer command');
    rendered.stdin.write('\r');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Allow command execution') === true
    ));
    expect(ui.state.queuedMessages).toMatchObject([
      { content: 'Please use a safer command' },
    ]);

    await waitForRender();
    rendered.stdin.write('\x1b[B');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Deny command execution') === true
    ));
    rendered.stdin.write('\r');

    expect(await settled).toMatchObject({
      message: 'Command execution denied',
    });
    app.cancel();
  });

  test('opens the Prompt panel with the default Prompt', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    rendered = render(
      <ThemeProvider>
        <Terminal app={new App({ directory: root })} />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));

    rendered.stdin.write('/prompt\r');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('a add') === true
    ));

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('› default  ✓');
    expect(frame).toContain('↑/↓ move · a add · e edit · d delete');
  });

  test('clears blocked input when escape is pressed', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    const app = new App({ directory: root });
    const ui = observe(app);
    rendered = render(
      <ThemeProvider>
        <Terminal app={app} />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));

    rendered.stdin.write('blocked message\r');
    await waitFor(() => (
      ui.state.pending === 1
      && ui.state.blocked?.type === 'missingApiKey'
    ));
    expect(ui.state.blocked?.type).toBe('missingApiKey');

    rendered.stdin.write('\x1b');
    await waitFor(() => ui.state.pending === 0);

    expect(ui.state.blocked).toBeNull();
  });

  test('copies a mouse selection', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    const wheelEvents = new EventEmitter();
    const selection = new TextSelection();
    selection.setFrame(['alpha beta']);
    const copied: string[] = [];
    rendered = render(
      <ThemeProvider>
        <Terminal
          app={new App({ directory: root })}
          copyText={async text => {
            copied.push(text);
          }}
          selection={selection}
          wheelEvents={wheelEvents}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));

    wheelEvents.emit('mouse', {
      type: 'press',
      button: 'left',
      x: 0,
      y: 0,
    });
    wheelEvents.emit('mouse', {
      type: 'drag',
      button: 'left',
      x: 4,
      y: 0,
    });
    wheelEvents.emit('mouse', {
      type: 'release',
      button: 'left',
      x: 4,
      y: 0,
    });
    await waitFor(() => copied.length === 1);

    expect(copied).toEqual(['alpha']);
    expect(rendered.lastFrame()).not.toContain('Copied selected text.');
  });

  test('does not select the empty input placeholder', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    const wheelEvents = new EventEmitter();
    const selection = new TextSelection();
    const copied: string[] = [];
    rendered = render(
      <ThemeProvider>
        <Terminal
          app={new App({ directory: root })}
          copyText={async text => {
            copied.push(text);
          }}
          selection={selection}
          wheelEvents={wheelEvents}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));
    await waitForRender();
    const lines = (rendered.lastFrame() ?? '').split('\n');
    const row = lines.findIndex(line => line.includes('Ask anything...'));
    selection.setFrame(lines);

    wheelEvents.emit('mouse', {
      type: 'press',
      button: 'left',
      x: 2,
      y: row,
    });
    wheelEvents.emit('mouse', {
      type: 'drag',
      button: 'left',
      x: 14,
      y: row,
    });
    wheelEvents.emit('mouse', {
      type: 'release',
      button: 'left',
      x: 14,
      y: row,
    });
    await waitForRender();

    expect(row).toBeGreaterThan(0);
    expect(selection.hasSelection()).toBe(false);
    expect(copied).toEqual([]);
  });

  test('selects text entered in the input area', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-terminal-'));
    const wheelEvents = new EventEmitter();
    const selection = new TextSelection();
    const copied: string[] = [];
    rendered = render(
      <ThemeProvider>
        <Terminal
          app={new App({ directory: root })}
          copyText={async text => {
            copied.push(text);
          }}
          selection={selection}
          wheelEvents={wheelEvents}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Ask anything...') === true
    ));
    rendered.stdin.write('alpha');
    await waitForRender();
    const lines = (rendered.lastFrame() ?? '').split('\n');
    const row = lines.findIndex(line => line.includes('› alpha'));
    selection.setFrame(lines);

    wheelEvents.emit('mouse', {
      type: 'press',
      button: 'left',
      x: 3,
      y: row,
    });
    wheelEvents.emit('mouse', {
      type: 'drag',
      button: 'left',
      x: 7,
      y: row,
    });
    wheelEvents.emit('mouse', {
      type: 'release',
      button: 'left',
      x: 7,
      y: row,
    });
    await waitForRender();

    expect(row).toBeGreaterThan(0);
    expect(selection.getText()).toBe('alpha');
    expect(copied).toEqual(['alpha']);
  });
});

function waitForRender(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}

async function waitFor(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 1_000;
  while (!check()) {
    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for render');
    }
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
