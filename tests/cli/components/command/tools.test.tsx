import { afterEach, describe, expect, test } from 'bun:test';
import { render } from 'ink-testing-library';
import ToolsPanel from '@/cli/components/command/tools.tsx';
import { ThemeProvider } from '@/cli/theme/index.ts';
import type { Tool } from '@/tools/index.ts';

const tools: readonly Tool[] = [
  {
    name: 'read_file',
    description: 'Read files',
    parameters: { type: 'object' },
    async execute() {
      return '';
    },
  },
  {
    name: 'read_directory',
    description: 'Read directories',
    parameters: { type: 'object' },
    async execute() {
      return '';
    },
  },
];

describe('ToolsPanel', () => {
  let rendered: ReturnType<typeof render> | null = null;

  afterEach(() => {
    rendered?.unmount();
    rendered = null;
  });

  test('lists tools with their enabled state', async () => {
    rendered = render(
      <ThemeProvider>
        <ToolsPanel
          tools={tools}
          disabled={new Set(['read_directory'])}
          onToggle={async () => {}}
          onClose={() => {}}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('read_directory') === true
    ));

    expect(rendered.lastFrame()).toContain('› read_file  ✓');
    expect(rendered.lastFrame()).toContain('  read_directory');
    expect(rendered.lastFrame()).not.toContain('read_directory  ✓');
  });

  test('toggles the highlighted tool', async () => {
    const toggled: Array<[string, boolean]> = [];
    rendered = render(
      <ThemeProvider>
        <ToolsPanel
          tools={tools}
          disabled={new Set()}
          onToggle={async (name, enabled) => {
            toggled.push([name, enabled]);
          }}
          onClose={() => {}}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('read_file') === true
    ));

    rendered.stdin.write('\x1b[B');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› read_directory') === true
    ));
    rendered.stdin.write('\r');
    await waitFor(() => toggled.length === 1);

    expect(toggled).toEqual([['read_directory', false]]);
  });

  test('enables a disabled highlighted tool', async () => {
    const toggled: Array<[string, boolean]> = [];
    rendered = render(
      <ThemeProvider>
        <ToolsPanel
          tools={tools}
          disabled={new Set(['read_file'])}
          onToggle={async (name, enabled) => {
            toggled.push([name, enabled]);
          }}
          onClose={() => {}}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› read_file') === true
    ));

    rendered.stdin.write('\r');
    await waitFor(() => toggled.length === 1);

    expect(toggled).toEqual([['read_file', true]]);
  });

  test('skips and disables unavailable tools', async () => {
    const toggled: Array<[string, boolean]> = [];
    rendered = render(
      <ThemeProvider>
        <ToolsPanel
          tools={tools}
          disabled={new Set()}
          unavailable={['read_directory']}
          onToggle={async (name, enabled) => {
            toggled.push([name, enabled]);
          }}
          onClose={() => {}}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('read_file') === true
    ));

    expect(rendered.lastFrame()).toContain('› read_file  ✓');
    expect(rendered.lastFrame()).toContain('  read_directory');
    expect(rendered.lastFrame()).not.toContain('unavailable');

    rendered.stdin.write('\x1b[B');
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(rendered.lastFrame()).toContain('› read_file  ✓');

    rendered.stdin.write('\x1b[A');
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(rendered.lastFrame()).toContain('› read_file  ✓');

    rendered.stdin.write('\r');
    await waitFor(() => toggled.length === 1);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(toggled).toEqual([['read_file', false]]);
  });

  test('reports toggle failures without losing the panel', async () => {
    const closed = 0;
    rendered = render(
      <ThemeProvider>
        <ToolsPanel
          tools={tools}
          disabled={new Set()}
          onToggle={async () => {
            throw new Error('cannot save tool state');
          }}
          onClose={() => {}}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('read_file') === true
    ));

    rendered.stdin.write(' ');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('cannot save tool state') === true
    ));

    expect(closed).toBe(0);
    expect(rendered.lastFrame()).toContain('read_file');
  });

  test('closes with escape', async () => {
    let closed = 0;
    rendered = render(
      <ThemeProvider>
        <ToolsPanel
          tools={tools}
          disabled={new Set()}
          onToggle={async () => {}}
          onClose={() => {
            closed += 1;
          }}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('read_file') === true
    ));

    rendered.stdin.write('\x1b');
    await waitFor(() => closed === 1);
  });
});

async function waitFor(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 1_000;
  while (!check()) {
    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for render');
    }
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
