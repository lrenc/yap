import { afterEach, describe, expect, test } from 'bun:test';
import { render } from 'ink-testing-library';
import PromptPanel from '@/cli/components/command/prompt.tsx';
import { ThemeProvider } from '@/cli/theme/index.ts';

describe('PromptPanel', () => {
  let rendered: ReturnType<typeof render> | null = null;

  afterEach(() => {
    rendered?.unmount();
    rendered = null;
  });

  test('lists prompts and selects the highlighted prompt', async () => {
    const selected: Array<string | undefined> = [];
    rendered = render(
      <ThemeProvider>
        <PromptPanel
          current={undefined}
          prompts={{
            list: async () => ['review'],
            read: async () => 'Review carefully',
            create: async () => {},
            update: async () => {},
          }}
          onSelect={async name => {
            selected.push(name);
          }}
          onDelete={async () => {}}
          onClose={() => {}}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('review') === true
    ));
    expect(rendered.lastFrame()).toContain('› default  ✓');

    rendered.stdin.write('\x1b[B');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› review') === true
    ));
    rendered.stdin.write('\r');
    await waitFor(() => selected.length === 1);

    expect(selected).toEqual(['review']);
  });

  test('selects the default Prompt with undefined', async () => {
    const selected: Array<string | undefined> = [];
    rendered = render(
      <ThemeProvider>
        <PromptPanel
          current='review'
          prompts={{
            list: async () => ['review'],
            read: async () => 'Review carefully',
            create: async () => {},
            update: async () => {},
          }}
          onSelect={async name => {
            selected.push(name);
          }}
          onDelete={async () => {}}
          onClose={() => {}}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('  review  ✓') === true
    ));

    rendered.stdin.write('\r');
    await waitFor(() => selected.length === 1);

    expect(selected).toEqual([undefined]);
  });

  test('uses the writing prefix for prompt input', async () => {
    rendered = render(
      <ThemeProvider>
        <PromptPanel
          current={undefined}
          prompts={{
            list: async () => [],
            read: async () => undefined,
            create: async () => {},
            update: async () => {},
          }}
          onSelect={async () => {}}
          onDelete={async () => {}}
          onClose={() => {}}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Loading Prompts...') === false
      && rendered?.lastFrame()?.includes('› default  ✓') === true
    ));

    rendered.stdin.write('a');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› concise') === true
    ));
  });

  test('ignores list actions while prompts are loading', async () => {
    let finish!: (names: string[]) => void;
    const listed = new Promise<string[]>(resolve => {
      finish = resolve;
    });
    let selected = 0;
    rendered = render(
      <ThemeProvider>
        <PromptPanel
          current={undefined}
          prompts={{
            list: () => listed,
            read: async () => undefined,
            create: async () => {},
            update: async () => {},
          }}
          onSelect={async () => {
            selected += 1;
          }}
          onDelete={async () => {}}
          onClose={() => {}}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Loading Prompts...') === true
    ));

    rendered.stdin.write('\r');
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(selected).toBe(0);

    finish([]);
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Loading Prompts...') === false
    ));
    rendered.stdin.write('\r');
    await waitFor(() => selected === 1);
  });

  test('creates a new Prompt and refreshes the list', async () => {
    const created: Array<[string, string]> = [];
    let closed = 0;
    rendered = render(
      <ThemeProvider>
        <PromptPanel
          current={undefined}
          prompts={{
            list: async () => created.map(([name]) => name),
            read: async () => undefined,
            create: async (name, text) => {
              created.push([name, text]);
            },
            update: async () => {},
          }}
          onSelect={async () => {}}
          onDelete={async () => {}}
          onClose={() => {
            closed += 1;
          }}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Loading Prompts...') === false
      && rendered?.lastFrame()?.includes('› default  ✓') === true
    ));

    rendered.stdin.write('a');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('New Prompt name') === true
    ));
    expect(rendered.lastFrame()).not.toContain(
      'Up to 16 characters; no whitespace; must be a valid file name.',
    );
    rendered.stdin.write('concise\r');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('New Prompt · concise') === true
    ));
    rendered.stdin.write('Be concise');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Be concise') === true
    ));
    rendered.stdin.write('\r');
    await waitFor(() => closed === 1);

    expect(created).toEqual([['concise', 'Be concise']]);
  });

  test('confirms before deleting the selected Prompt', async () => {
    const deleted: string[] = [];
    let names = ['review'];
    let closed = 0;
    rendered = render(
      <ThemeProvider>
        <PromptPanel
          current='review'
          prompts={{
            list: async () => names,
            read: async () => 'Review carefully',
            create: async () => {},
            update: async () => {},
          }}
          onSelect={async () => {}}
          onDelete={async name => {
            deleted.push(name);
            names = [];
          }}
          onClose={() => {
            closed += 1;
          }}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('  review  ✓') === true
    ));

    rendered.stdin.write('\x1b[B');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› review  ✓') === true
    ));
    rendered.stdin.write('d');
    await waitFor(() => (
      rendered?.lastFrame()?.includes(
        'Delete “review” and restore the default Prompt?',
      ) === true
    ));
    expect(deleted).toEqual([]);

    rendered.stdin.write('\r');
    await waitFor(() => closed === 1);
    expect(deleted).toEqual(['review']);
  });

  test('edits an existing Prompt and saves its content', async () => {
    const updated: Array<[string, string]> = [];
    let closed = 0;
    rendered = render(
      <ThemeProvider>
        <PromptPanel
          current='review'
          prompts={{
            list: async () => ['review'],
            read: async () => 'Old content',
            create: async () => {},
            update: async (name, text) => {
              updated.push([name, text]);
            },
          }}
          onSelect={async () => {}}
          onDelete={async () => {}}
          onClose={() => {
            closed += 1;
          }}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('  review  ✓') === true
    ));

    rendered.stdin.write('\x1b[B');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› review  ✓') === true
    ));
    rendered.stdin.write('e');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Edit Prompt · review') === true
    ));
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› Old content') === true
    ));
    rendered.stdin.write('\r');
    await waitFor(() => closed === 1);

    expect(updated).toEqual([['review', 'Old content']]);
  });

  test('rejects invalid Prompt names and returns to the list', async () => {
    rendered = render(
      <ThemeProvider>
        <PromptPanel
          current={undefined}
          prompts={{
            list: async () => [],
            read: async () => undefined,
            create: async () => {},
            update: async () => {},
          }}
          onSelect={async () => {}}
          onDelete={async () => {}}
          onClose={() => {}}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Loading Prompts...') === false
      && rendered?.lastFrame()?.includes('› default  ✓') === true
    ));

    rendered.stdin.write('a');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('New Prompt name') === true
    ));
    rendered.stdin.write('bad name\r');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('Invalid prompt name') === true
    ));

    rendered.stdin.write('\x1b');
    await waitFor(() => (
      rendered?.lastFrame()?.includes('› default  ✓') === true
    ));
  });

  test('reports listing errors and closes from the list view', async () => {
    let closed = 0;
    rendered = render(
      <ThemeProvider>
        <PromptPanel
          current={undefined}
          prompts={{
            list: async () => {
              throw new Error('cannot list');
            },
            read: async () => undefined,
            create: async () => {},
            update: async () => {},
          }}
          onSelect={async () => {}}
          onDelete={async () => {}}
          onClose={() => {
            closed += 1;
          }}
        />
      </ThemeProvider>,
    );
    await waitFor(() => (
      rendered?.lastFrame()?.includes('cannot list') === true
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
