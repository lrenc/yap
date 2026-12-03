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
import type { Tool } from '@/tools/index.ts';
import { observe } from '../helpers/ui.ts';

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
    expect(frame).toContain(
      '/ commands · Enter send · Drag text to copy · Ctrl+C exit',
    );
    expect(frame).toContain(
      'Context 0.0% · 0 / 1.0M tokens',
    );
    expect(frame).not.toContain('Compactions');
    expect(frame).toContain('› Ask anything...');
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
    expect(frame).toContain('/model      Select a model');
    expect(frame).toContain('/config     Open configuration settings');
    expect(frame).toContain('/prompt     Manage Prompts');
    expect(frame).toContain('/tools      Manage tools');
    expect(frame).toContain('/new        Start a new chat');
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
