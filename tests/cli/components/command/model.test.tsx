import { afterEach, describe, expect, test } from 'bun:test';
import { render } from 'ink-testing-library';
import ModelPanel from '@/cli/components/command/model.tsx';
import { ThemeProvider } from '@/cli/theme/index.ts';
import type { Model } from '@/model/types.ts';

const models: readonly Model[] = [
  {
    id: 'flash',
    name: 'Flash',
    providerId: 'test',
    contextWindow: 1_000,
    reasoningEfforts: ['low'],
    params: { max_output_tokens: 100 },
    compaction: {
      inputLimitRatio: 0.05,
      triggerRatio: 0.9,
      keepRecentMinRatio: 0.03,
      keepRecentTargetRatio: 0.05,
      summaryMaxTokens: 8_192,
      safetyMarginTokens: 4_096,
    },
  },
  {
    id: 'pro',
    name: 'Pro',
    providerId: 'test',
    contextWindow: 1_000,
    reasoningEfforts: ['high'],
    params: { max_output_tokens: 100 },
    compaction: {
      inputLimitRatio: 0.05,
      triggerRatio: 0.9,
      keepRecentMinRatio: 0.03,
      keepRecentTargetRatio: 0.05,
      summaryMaxTokens: 8_192,
      safetyMarginTokens: 4_096,
    },
  },
];

describe('ModelPanel', () => {
  let rendered: ReturnType<typeof render> | null = null;

  afterEach(() => {
    rendered?.unmount();
    rendered = null;
  });

  test('starts on the active model and saves the highlighted selection', async () => {
    const saved: string[] = [];
    let closed = 0;
    rendered = render(
      <ThemeProvider>
        <ModelPanel
          models={models}
          current='pro'
          onSave={async id => {
            saved.push(id);
          }}
          onClose={() => {
            closed += 1;
          }}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Pro  ✓') === true
    ));

    rendered.stdin.write('\x1b[A');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Flash') === true
    ));
    rendered.stdin.write('\r');
    await waitFor(() => saved.length === 1);
    await waitFor(() => closed === 1);

    expect(saved).toEqual(['flash']);
    expect(closed).toBe(1);
  });

  test('keeps the panel open and reports save failures', async () => {
    let closed = 0;
    rendered = render(
      <ThemeProvider>
        <ModelPanel
          models={models}
          current='flash'
          onSave={async () => {
            throw new Error('cannot save model');
          }}
          onClose={() => {
            closed += 1;
          }}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Flash  ✓') === true
    ));

    rendered.stdin.write('\r');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('cannot save model') === true
    ));

    expect(closed).toBe(0);

    rendered.stdin.write('\x1b');
    await waitFor(() => closed === 1);
  });

  test('serializes saves while a selection is pending', async () => {
    let finish!: () => void;
    let saves = 0;
    rendered = render(
      <ThemeProvider>
        <ModelPanel
          models={models}
          current='flash'
          onSave={() => {
            saves += 1;
            return new Promise<void>(resolve => {
              finish = resolve;
            });
          }}
          onClose={() => {}}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Flash  ✓') === true
    ));

    rendered.stdin.write('\r');
    await waitFor(() => rendersSaving(rendered));
    rendered.stdin.write('\r');
    await new Promise(resolve => setTimeout(resolve, 20));

    expect(saves).toBe(1);
    finish();
    await waitFor(() => rendersSaving(rendered) === false);
  });
});

function rendersSaving(
  rendered: ReturnType<typeof render> | null,
): boolean {
  return rendered?.lastFrame()?.includes('Saving...') === true;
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
