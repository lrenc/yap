import { afterEach, describe, expect, test } from 'bun:test';
import { render } from 'ink-testing-library';
import stringWidth from 'string-width';
import { MarkdownMessage } from '@/cli/components/markdown/index.tsx';
import { blockSpacing } from '@/cli/components/markdown/layout.ts';
import { ThemeProvider } from '@/cli/theme/index.ts';

describe('MarkdownMessage', () => {
  let rendered: ReturnType<typeof render> | null = null;

  afterEach(() => {
    rendered?.unmount();
    rendered = null;
  });

  test('uses two-column horizontal spacing for top-level blocks', () => {
    expect(blockSpacing(false)).toEqual({
      paddingLeft: 2,
      paddingRight: 2,
    });
    expect(blockSpacing(true)).toEqual({});
  });

  test('adds a blank line between top-level Markdown blocks', async () => {
    rendered = render(
      <ThemeProvider>
        <MarkdownMessage
          messageId='spaced'
          source={'first\n\nsecond'}
        />
      </ThemeProvider>,
    );
    await renderTicks();

    expect(rendered.lastFrame()).toMatch(/  first\n\n  second/u);
  });

  test('renders common Markdown as terminal text', async () => {
    rendered = render(
      <ThemeProvider>
        <MarkdownMessage
          messageId='assistant:1'
          source={[
            '# Title',
            '',
            'Hello **world** with `code` and [link](https://example.com).',
            '',
            '- one',
            '- two',
            '',
            '> quoted',
            '',
            '```ts',
            'const x = 1;',
            '```',
          ].join('\n')}
        />
      </ThemeProvider>,
    );
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('Title');
    expect(frame).toContain(
      'Hello world with code and link (https://example.com).',
    );
    expect(frame).toContain('• one');
    expect(frame).toContain('• two');
    expect(frame).toContain('quoted');
    expect(frame).toContain('const x = 1;');
    expect(frame).not.toContain('**');
    expect(frame).not.toContain('```');
  });

  test('appends the streaming cursor to the active Markdown block', async () => {
    rendered = render(
      <ThemeProvider>
        <MarkdownMessage
          messageId='active'
          source='streaming **now**'
          streaming
        />
      </ThemeProvider>,
    );
    await renderTicks();

    expect(rendered.lastFrame()).toContain('streaming now▌');
  });

  test('shows a cursor while an empty message is streaming', async () => {
    rendered = render(
      <ThemeProvider>
        <MarkdownMessage
          messageId='empty'
          source=''
          streaming
        />
      </ThemeProvider>,
    );
    await renderTicks();

    expect(rendered.lastFrame()).toContain('▌');
  });

  test('renders an empty completed message as nothing', async () => {
    rendered = render(
      <ThemeProvider>
        <MarkdownMessage
          messageId='empty'
          source=''
        />
      </ThemeProvider>,
    );
    await renderTicks();

    expect(rendered.lastFrame()).toBe('');
  });

  test('renders emphasis, strikes, images, rules, and ordered lists', async () => {
    rendered = render(
      <ThemeProvider>
        <MarkdownMessage
          messageId='extended'
          source={[
            '## Subtitle',
            '',
            '*italic* ~~deleted~~ ![logo](https://example.com/logo.png)',
            '',
            '---',
            '',
            '1. first',
            '2. second',
          ].join('\n')}
        />
      </ThemeProvider>,
    );
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('Subtitle');
    expect(frame).toContain('italic');
    expect(frame).toContain('deleted');
    expect(frame).toContain('logo (https://example.com/logo.png)');
    expect(frame).toContain('─');
    expect(frame).toContain('1. first');
    expect(frame).toContain('2. second');
  });

  test('renders aligned tables and directory trees', async () => {
    rendered = render(
      <ThemeProvider>
        <MarkdownMessage
          messageId='structured'
          source={[
            '| Name | Count |',
            '| :--- | ---: |',
            '| alpha | 2 |',
            '| beta | 10 |',
            '',
            'src/',
            '├── cli/',
            '│   └── index.tsx',
            '└── app/',
          ].join('\n')}
        />
      </ThemeProvider>,
    );
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    const tableFrame = frame.split('\n').slice(0, 4).join('\n');
    expect(tableFrame).not.toContain('━');
    expect(tableFrame).toContain('────');
    expect(tableFrame).toContain('│');
    expect(tableFrame).not.toContain('┌');
    expect(tableFrame).not.toContain('└');
    expect(frame).toContain('beta  │    10\n\n  src/');
    expect(frame).toContain('Name');
    expect(frame).toContain('Count');
    expect(frame).toMatch(/\s+10\s*$/mu);
    expect(frame).toContain('├── cli/');
    expect(frame).toContain('│   └── index.tsx');
  });

  test('updates a streaming source after the parse interval', async () => {
    const tree = (source: string) => (
      <ThemeProvider>
        <MarkdownMessage
          messageId='active'
          source={source}
          streaming
        />
      </ThemeProvider>
    );
    rendered = render(tree('first'));
    await renderTicks();

    rendered.rerender(tree('first **second**'));
    await new Promise(resolve => setTimeout(resolve, 80));

    expect(rendered.lastFrame()).toContain('first second▌');
    expect(rendered.lastFrame()).not.toContain('**');
  });

  test('coalesces rapid updates into the latest source', async () => {
    const tree = (source: string) => (
      <ThemeProvider>
        <MarkdownMessage
          messageId='active'
          source={source}
          streaming
        />
      </ThemeProvider>
    );
    rendered = render(tree('first'));
    await renderTicks();

    rendered.rerender(tree('first\n\nsecond'));
    rendered.rerender(tree('first\n\nsecond\n\nthird'));
    await new Promise(resolve => setTimeout(resolve, 80));

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('first');
    expect(frame).toContain('second');
    expect(frame).toContain('third▌');
  });

  test('reconciles Markdown when streaming finishes', async () => {
    const tree = (source: string, streaming: boolean) => (
      <ThemeProvider>
        <MarkdownMessage
          messageId='active'
          source={source}
          streaming={streaming}
        />
      </ThemeProvider>
    );
    rendered = render(tree('[site]\n\nheading', true));
    await renderTicks();

    rendered.rerender(tree(
      '[site]\n\nheading\n\n[site]: https://example.com',
      false,
    ));
    await renderTicks();

    expect(rendered.lastFrame()).toContain(
      'site (https://example.com)',
    );
  });

  test('finishes an incrementally parsed source when streaming ends', async () => {
    const source = '[site]\n\nheading\n\n[site]: https://example.com';
    const tree = (text: string, streaming: boolean) => (
      <ThemeProvider>
        <MarkdownMessage
          messageId='active'
          source={text}
          streaming={streaming}
        />
      </ThemeProvider>
    );
    rendered = render(tree('[site]\n\nheading', true));
    await renderTicks();

    rendered.rerender(tree(source, true));
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(rendered.lastFrame()).toContain('[site]');

    rendered.rerender(tree(source, false));
    await renderTicks();

    expect(rendered.lastFrame()).toContain(
      'site (https://example.com)',
    );
  });

  test('stacks a wide table when the terminal is too narrow', async () => {
    rendered = render(
      <ThemeProvider>
        <MarkdownMessage
          messageId='wide-table'
          source={[
            '| Name | Type | Status | Owner | Notes |',
            '| --- | --- | --- | --- | --- |',
            '| alpha | service | active | team | first |',
          ].join('\n')}
        />
      </ThemeProvider>,
    );
    Object.defineProperty(rendered.stdout, 'columns', {
      configurable: true,
      value: 20,
    });
    rendered.stdout.emit('resize');
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('Row 1');
    expect(frame).toContain('Name:');
    expect(frame).toContain('alpha');
    expect(frame).not.toContain('┌');
  });

  test('uses natural table widths', async () => {
    rendered = render(
      <ThemeProvider>
        <MarkdownMessage
          messageId='full-width-table'
          source={[
            '| Name | Type |',
            '| --- | --- |',
            '| foo | bar |',
            '| longer value | qux |',
          ].join('\n')}
        />
      </ThemeProvider>,
    );
    Object.defineProperty(rendered.stdout, 'columns', {
      configurable: true,
      value: 60,
    });
    rendered.stdout.emit('resize');
    await renderTicks();

    const dividers = (rendered.lastFrame() ?? '')
      .split('\n')
      .filter(line => line.includes('─'))
      .map(line => stringWidth(line.trimStart()));
    expect(dividers).toEqual([19]);
  });

  test('accounts for link destinations in table widths', async () => {
    rendered = render(
      <ThemeProvider>
        <MarkdownMessage
          messageId='links-table'
          source={[
            '| Name | Link | Note |',
            '| --- | --- | --- |',
            '| alpha | [site](https://example.com) | ok |',
          ].join('\n')}
        />
      </ThemeProvider>,
    );
    Object.defineProperty(rendered.stdout, 'columns', {
      configurable: true,
      value: 80,
    });
    rendered.stdout.emit('resize');
    await renderTicks();

    const [header, , row] = (rendered.lastFrame() ?? '').split('\n');
    const dividerColumns = (line = '') => Array.from(line.matchAll(/│/gu))
      .map(match => stringWidth(
        line.slice(0, match.index),
      ));
    expect(dividerColumns(row)).toEqual(dividerColumns(header));
  });

  test('renders header-only tables when stacked', async () => {
    rendered = render(
      <ThemeProvider>
        <MarkdownMessage
          messageId='header-only-table'
          source={[
            '| A | B | C | D | E |',
            '| --- | --- | --- | --- | --- |',
          ].join('\n')}
        />
      </ThemeProvider>,
    );
    Object.defineProperty(rendered.stdout, 'columns', {
      configurable: true,
      value: 20,
    });
    rendered.stdout.emit('resize');
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    for (const label of ['A', 'B', 'C', 'D', 'E']) {
      expect(frame).toContain(label);
    }
  });

  test('wraps long table cells instead of truncating them', async () => {
    rendered = render(
      <ThemeProvider>
        <MarkdownMessage
          messageId='wrapped-table'
          source={[
            '| Name | Description |',
            '| --- | --- |',
            '| alpha | this is a long description that should wrap without ellipsis |',
            '| beta | short |',
          ].join('\n')}
        />
      </ThemeProvider>,
    );
    Object.defineProperty(rendered.stdout, 'columns', {
      configurable: true,
      value: 40,
    });
    rendered.stdout.emit('resize');
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('that should wrap without');
    expect(frame).toContain('ellipsis');
    expect(frame).not.toContain('...');
  });
});

async function renderTicks(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0));
  await new Promise(resolve => setTimeout(resolve, 0));
}
