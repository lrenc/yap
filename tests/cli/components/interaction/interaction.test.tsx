import { afterEach, describe, expect, test } from 'bun:test';
import { render } from 'ink-testing-library';
import Interaction from '@/cli/components/interaction/index.tsx';
import { ThemeProvider } from '@/cli/theme/index.ts';

describe('Interaction', () => {
  let rendered: ReturnType<typeof render> | null = null;

  afterEach(() => {
    rendered?.unmount();
    rendered = null;
  });

  test('shows a down arrow when there is unseen output', async () => {
    rendered = render(
      <ThemeProvider>
        <Interaction value='' newOutput />
      </ThemeProvider>,
    );
    await waitForRender();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('↓ Ask anything...');
    expect(frame).not.toContain('›');
  });
});

function waitForRender(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}
