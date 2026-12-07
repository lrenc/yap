import { afterEach, describe, expect, test } from 'bun:test';
import { useState } from 'react';
import { Box, Text } from 'ink';
import { render } from 'ink-testing-library';
import Input from '@/cli/components/input/index.tsx';
import type { InputProps } from '@/cli/components/input/index.tsx';
import type { DraftChangeReason } from '@/cli/types.ts';

describe('Input', () => {
  let rendered: ReturnType<typeof render> | null = null;

  afterEach(() => {
    rendered?.unmount();
    rendered = null;
  });

  test('renders prefix and placeholder', async () => {
    rendered = render(
      <Box width={30}>
        <Harness
          prefix='› '
          prefixColor='blue'
          placeholder='Ask anything...'
          paddingX={1}
        />
      </Box>,
    );
    await waitForRender();

    expect(rendered.lastFrame()).toContain('› Ask anything...');
  });

  test('renders a custom prefix node', async () => {
    rendered = render(
      <Box width={30}>
        <Harness
          prefix={<Text color='red'>! </Text>}
          initialValue='blocked'
        />
      </Box>,
    );
    await waitForRender();

    expect(rendered.lastFrame()).toContain('! blocked');
  });

  test('edits the controlled value', async () => {
    rendered = render(
      <Box width={20}>
        <Harness />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('hello');
    await waitForRender();

    expect(rendered.lastFrame()).toContain('hello');
  });

  test('copies with Cmd+C without inserting c', async () => {
    let copied = 0;
    rendered = render(
      <Box width={20}>
        <Harness
          initialValue='draft'
          onCopy={() => {
            copied += 1;
          }}
        />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('\x1b[99;9u');
    await waitForRender();

    expect(copied).toBe(1);
    expect(rendered.lastFrame()).toContain('draft');
    expect(rendered.lastFrame()).not.toContain('draftc');
  });

  test('syncs values replaced by the parent', async () => {
    rendered = render(
      <Box width={20}>
        <Input value='first' onChange={() => {}} />
      </Box>,
    );
    await waitForRender();

    rendered.rerender(
      <Box width={20}>
        <Input value='second' onChange={() => {}} />
      </Box>,
    );
    await waitForRender();

    expect(rendered.lastFrame()).toContain('second');
    expect(rendered.lastFrame()).not.toContain('first');
  });

  test('applies rapid text and cursor events in order', async () => {
    rendered = render(
      <Box width={20}>
        <Harness />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('ABCD');
    rendered.stdin.write('\x1b[D');
    rendered.stdin.write('\x1b[D');
    rendered.stdin.write('\x1b[D');
    rendered.stdin.write('X');
    await waitForRender();

    expect(rendered.lastFrame()).toContain('AXBCD');
  });

  test('applies rapid backspaces independently', async () => {
    rendered = render(
      <Box width={20}>
        <Harness initialValue='abc' />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('\x7f');
    rendered.stdin.write('\x7f');
    await waitForRender();

    expect(rendered.lastFrame()).toContain('a');
    expect(rendered.lastFrame()).not.toContain('ab');
  });

  test('submits the latest value and clears by default', async () => {
    const changes: [string, DraftChangeReason][] = [];
    const submitted: string[] = [];
    rendered = render(
      <Box width={20}>
        <Harness
          onChange={(value, reason) => {
            changes.push([value, reason]);
          }}
          onSubmit={value => submitted.push(value)}
        />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('hello');
    rendered.stdin.write('\r');
    await waitForRender();

    expect(submitted).toEqual(['hello']);
    expect(changes).toContainEqual(['hello', 'input']);
    expect(changes).toContainEqual(['', 'submit']);
    expect(rendered.lastFrame()).not.toContain('hello');
  });

  test('can keep the value after submission', async () => {
    const submitted: string[] = [];
    rendered = render(
      <Box width={20}>
        <Harness
          initialValue='keep'
          clearOnSubmit={false}
          onSubmit={value => submitted.push(value)}
        />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('\r');
    await waitForRender();

    expect(submitted).toEqual(['keep']);
    expect(rendered.lastFrame()).toContain('keep');
  });

  test('keeps input when no submit handler is provided', async () => {
    rendered = render(
      <Box width={20}>
        <Harness />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('hello\r');
    await waitForRender();

    expect(rendered.lastFrame()).toContain('hello');
  });

  test('handles multiple submissions in one terminal batch', async () => {
    const submitted: string[] = [];
    rendered = render(
      <Box width={30}>
        <Harness onSubmit={value => submitted.push(value)} />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('first\rsecond\r');
    await waitForRender();

    expect(submitted).toEqual(['first', 'second']);
    expect(rendered.lastFrame()).not.toContain('firstsecond');
  });

  test('inserts newlines with Shift+Enter in multiline mode', async () => {
    const changes: string[] = [];
    rendered = render(
      <Box width={20}>
        <Harness
          onChange={value => {
            changes.push(value);
          }}
        />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('one');
    rendered.stdin.write('\x1b[13;2u');
    rendered.stdin.write('two');
    await waitForRender();

    expect(changes.at(-1)).toBe('one\ntwo');
    expect(rendered.lastFrame()).toContain('one');
    expect(rendered.lastFrame()).toContain('two');
  });

  test('ignores newline keys in single-line mode', async () => {
    const changes: string[] = [];
    rendered = render(
      <Box width={20}>
        <Harness
          multiline={false}
          onChange={value => {
            changes.push(value);
          }}
        />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('one');
    rendered.stdin.write('\x1b[13;2u');
    rendered.stdin.write('two');
    await waitForRender();

    expect(changes.at(-1)).toBe('onetwo');
  });

  test('ignores vertical movement in single-line mode', async () => {
    const changes: string[] = [];
    rendered = render(
      <Box width={3}>
        <Harness
          initialValue='abcdef'
          multiline={false}
          onChange={value => {
            changes.push(value);
          }}
        />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('\x1b[A');
    rendered.stdin.write('X');
    await waitForRender();

    expect(changes.at(-1)).toBe('abcdefX');
  });

  test('inserts newlines with Alt+Enter in multiline mode', async () => {
    const changes: string[] = [];
    rendered = render(
      <Box width={20}>
        <Harness
          onChange={value => {
            changes.push(value);
          }}
        />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('one');
    rendered.stdin.write('\x1b\r');
    rendered.stdin.write('two');
    await waitForRender();

    expect(changes.at(-1)).toBe('one\ntwo');
  });

  test('preserves consecutive newlines', async () => {
    const changes: string[] = [];
    rendered = render(
      <Box width={20}>
        <Harness
          onChange={value => {
            changes.push(value);
          }}
        />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('a');
    rendered.stdin.write('\x1b[13;2u'.repeat(3));
    rendered.stdin.write('x');
    await waitForRender();

    expect(changes.at(-1)).toBe('a\n\n\nx');
    expect(rendered.lastFrame()).toContain('x');
  });

  test('moves vertically between input lines', async () => {
    rendered = render(
      <Box width={20}>
        <Harness initialValue={'one\ntwo'} />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('\x1b[A');
    await waitForRender();
    rendered.stdin.write('X');
    await waitForRender();

    expect(rendered.lastFrame()).toContain('oneX');
    expect(rendered.lastFrame()).toContain('two');
  });

  test('keeps the draft when vertical movement is unavailable', async () => {
    rendered = render(
      <Box width={20}>
        <Harness initialValue='only line' />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('\x1b[A');
    await waitForRender();

    expect(rendered.lastFrame()).toContain('only line');
  });

  test('lets navigation handlers consume arrow keys', async () => {
    const directions: string[] = [];
    rendered = render(
      <Box width={20}>
        <Harness
          onNavigate={direction => {
            directions.push(direction);
            return true;
          }}
        />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('\x1b[A');
    rendered.stdin.write('\x1b[B');
    await waitForRender();

    expect(directions).toEqual(['up', 'down']);
  });

  test('preserves pasted line breaks', async () => {
    const changes: string[] = [];
    rendered = render(
      <Box width={20}>
        <Harness
          onChange={value => {
            changes.push(value);
          }}
        />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('\x1b[200~a\rb\tc\x1b[201~');
    await waitForRender();

    expect(changes.at(-1)).toBe('a\rb\tc');
  });

  test('removes pasted line breaks in single-line mode', async () => {
    const changes: string[] = [];
    rendered = render(
      <Box width={20}>
        <Harness
          multiline={false}
          onChange={value => {
            changes.push(value);
          }}
        />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('\x1b[200~a\rb\nc\x1b[201~');
    await waitForRender();

    expect(changes.at(-1)).toBe('abc');
  });

  test('ignores input while disabled', async () => {
    let submits = 0;
    rendered = render(
      <Box width={20}>
        <Harness
          initialValue='locked'
          disabled
          onSubmit={() => {
            submits += 1;
          }}
        />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('hidden\r');
    await waitForRender();

    expect(rendered.lastFrame()).toContain('locked');
    expect(rendered.lastFrame()).not.toContain('hidden');
    expect(submits).toBe(0);
  });

  test('scrolls the editable viewport when content exceeds maxRows', async () => {
    rendered = render(
      <Box width={20}>
        <Harness
          initialValue={'one\ntwo\nthree\nfour'}
          maxRows={3}
        />
      </Box>,
    );
    await waitForRender();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('two');
    expect(frame).toContain('three');
    expect(frame).toContain('four');
    expect(frame).not.toContain('one');
  });

  test('reports escape as cancellation', async () => {
    let escapes = 0;
    rendered = render(
      <Box width={20}>
        <Harness
          onEscape={() => {
            escapes += 1;
          }}
        />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('\x1b[27u');
    await waitForRender();

    expect(escapes).toBe(1);
  });

  test('ignores Kitty protocol responses and key releases', async () => {
    let submits = 0;
    rendered = render(
      <Box width={20}>
        <Harness
          onSubmit={() => {
            submits += 1;
          }}
        />
      </Box>,
    );
    await waitForRender();

    rendered.stdin.write('\x1b[?0u');
    rendered.stdin.write('\x1b[13u');
    rendered.stdin.write('\x1b[13;1:3u');
    rendered.stdin.write('hello');
    await waitForRender();

    expect(submits).toBe(1);
    expect(rendered.lastFrame()).toContain('hello');
    expect(rendered.lastFrame()).not.toContain('[?0u');
  });
});

function Harness({
  initialValue = '',
  onChange,
  ...props
}: Omit<InputProps, 'value' | 'onChange'> & {
  initialValue?: string;
  onChange?: (value: string, reason: DraftChangeReason) => void;
}) {
  const [value, setValue] = useState(initialValue);
  return (
    <Input
      {...props}
      value={value}
      onChange={(next, reason) => {
        setValue(next);
        onChange?.(next, reason);
      }}
    />
  );
}

function waitForRender(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}
