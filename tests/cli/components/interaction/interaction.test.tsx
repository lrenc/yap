import { afterEach, describe, expect, test } from 'bun:test';
import { Text } from 'ink';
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

  test('can render menu content in place of the input', async () => {
    rendered = render(
      <ThemeProvider>
        <Interaction
          value='hidden draft'
          focus={false}
          showInput={false}
        >
          <Text>Choose an option</Text>
        </Interaction>
      </ThemeProvider>,
    );
    await waitForRender();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('Choose an option');
    expect(frame).not.toContain('? Choose an option');
    expect(frame).not.toContain('hidden draft');
  });

  test('restores the controlled draft after the menu closes', async () => {
    const tree = (showInput: boolean) => (
      <ThemeProvider>
        <Interaction
          value='half-written draft'
          focus={showInput}
          showInput={showInput}
        >
          <Text>Choose an option</Text>
        </Interaction>
      </ThemeProvider>
    );
    rendered = render(tree(true));
    await waitForRender();
    expect(rendered.lastFrame()).toContain('half-written draft');

    rendered.rerender(tree(false));
    await waitForRender();
    expect(rendered.lastFrame()).toContain('Choose an option');

    rendered.rerender(tree(true));
    await waitForRender();
    expect(rendered.lastFrame()).toContain('half-written draft');
  });
});

function waitForRender(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}
