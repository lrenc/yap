import { afterEach, describe, expect, test } from 'bun:test';
import { render } from 'ink-testing-library';
import ConfigPanel from '@/cli/components/command/config.tsx';
import { ThemeProvider } from '@/cli/theme/index.ts';
import { models } from '@/model/index.ts';

describe('ConfigPanel', () => {
  let rendered: ReturnType<typeof render> | null = null;

  test('checks only default when using the model default', async () => {
    const efforts: Array<string | undefined> = [];
    rendered = render(
      <ThemeProvider>
        <ConfigPanel
          model={models[0]!}
          reasoningEffort='high'
          customReasoningEffort={false}
          status='missing'
          onSaveApiKey={async () => {}}
          onClearApiKey={async () => {}}
          onSaveReasoningEffort={async effort => {
            efforts.push(effort);
          }}
          onClose={() => {}}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Reasoning Effort') === true
    ));

    rendered.stdin.write('\x1b[B');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Reasoning Effort') === true
    ));
    rendered.stdin.write('\r');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› default  ✓') === true
    ));
    rendered.stdin.write('\r');
    await waitFor(() => efforts.length === 1);

    expect(rendered.lastFrame()).not.toContain('high  ✓');
    expect(efforts).toEqual([undefined]);
  });

  afterEach(() => {
    rendered?.unmount();
    rendered = null;
  });

  test('shows effective values and save errors', async () => {
    rendered = render(
      <ThemeProvider>
        <ConfigPanel
          model={models[0]!}
          reasoningEffort='high'
          customReasoningEffort
          status='missing'
          onSaveApiKey={async () => {
            throw new Error('read-only secrets');
          }}
          onClearApiKey={async () => {}}
          onSaveReasoningEffort={async () => {}}
          onClose={() => {}}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Reasoning Effort') === true
    ));

    expect(rendered.lastFrame()).toContain(
      '› API Key  not configured',
    );
    expect(rendered.lastFrame()).toContain('Reasoning Effort  high');
    expect(rendered.lastFrame()).not.toContain('╭');

    rendered.stdin.write('\r');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('⚷ Enter API Key') === true
    ));
    rendered.stdin.write('sk-test\r');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('read-only secrets') === true
    ));
  });

  test('requires confirmation before clearing a configured key', async () => {
    let cleared = 0;
    let closed = 0;
    rendered = render(
      <ThemeProvider>
        <ConfigPanel
          model={models[0]!}
          reasoningEffort='high'
          customReasoningEffort
          status='configured'
          onSaveApiKey={async () => {}}
          onClearApiKey={async () => {
            cleared += 1;
          }}
          onSaveReasoningEffort={async () => {}}
          onClose={() => {
            closed += 1;
          }}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› API Key  configured') === true
    ));

    rendered.stdin.write('c');
    await waitFor(() => (
      rendered?.lastFrame()?.includes(
        'Clear the stored API Key? Press Enter to confirm.',
      ) === true
    ));
    expect(cleared).toBe(0);

    rendered.stdin.write('\r');
    await waitFor(() => closed === 1);
    expect(cleared).toBe(1);
  });

  test('supports escaping the key editor and closing the panel', async () => {
    let closed = 0;
    rendered = render(
      <ThemeProvider>
        <ConfigPanel
          model={models[0]!}
          reasoningEffort='high'
          customReasoningEffort
          status='missing'
          onSaveApiKey={async () => {}}
          onClearApiKey={async () => {}}
          onSaveReasoningEffort={async () => {}}
          onClose={() => {
            closed += 1;
          }}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› API Key') === true
    ));

    rendered.stdin.write('\r');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('⚷ Enter API Key') === true
    ));

    rendered.stdin.write('\x1b');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› API Key') === true
    ));
    rendered.stdin.write('\x1b');
    await waitFor(() => closed === 1);
  });

  test('reports effort save failures without closing', async () => {
    let closed = 0;
    rendered = render(
      <ThemeProvider>
        <ConfigPanel
          model={models[0]!}
          reasoningEffort='high'
          customReasoningEffort
          status='missing'
          onSaveApiKey={async () => {}}
          onClearApiKey={async () => {}}
          onSaveReasoningEffort={async () => {
            throw new Error('effort write failed');
          }}
          onClose={() => {
            closed += 1;
          }}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Reasoning Effort') === true
    ));

    rendered.stdin.write('\x1b[B');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Reasoning Effort') === true
    ));
    rendered.stdin.write('\r');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› high  ✓') === true
    ));
    rendered.stdin.write('\r');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('effort write failed') === true
    ));

    expect(closed).toBe(0);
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
