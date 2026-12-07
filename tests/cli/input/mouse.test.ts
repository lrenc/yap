import { describe, expect, test } from 'bun:test';
import { PassThrough } from 'node:stream';
import { createMouseInput, filterMouseInput } from '@/cli/input/mouse.ts';
import type { MouseEvent, MouseInput } from '@/cli/input/mouse.ts';

const SGR_UP = '\x1b[<64;10;5M';
const SGR_DOWN = '\x1b[<65;10;5M';
const X10_UP = '\x1b[M\x60\x21\x21';
const X10_DOWN = '\x1b[M\x61\x21\x21';

describe('filterMouseInput', () => {
  test('normalizes pointer press, drag, and release events', () => {
    const input = [
      '\x1b[<0;2;3M',
      '\x1b[<32;4;5M',
      '\x1b[<0;4;5m',
    ].join('');
    const events: MouseEvent[] = [];
    const result = filterMouseInput(
      input,
      () => {},
      event => events.push(event),
    );

    expect(result).toEqual({ text: '', pending: '' });
    expect(events).toEqual([
      { type: 'press', button: 'left', x: 1, y: 2 },
      { type: 'drag', button: 'left', x: 3, y: 4 },
      { type: 'release', button: 'left', x: 3, y: 4 },
    ]);
  });

  test('reports wheel events as normalized pointer events', () => {
    const events: MouseEvent[] = [];
    const result = filterMouseInput(
      SGR_UP,
      () => {},
      event => events.push(event),
    );

    expect(result).toEqual({ text: '', pending: '' });
    expect(events).toEqual([
      { type: 'wheel', button: 'none', x: 9, y: 4 },
    ]);
  });

  test('preserves text and extracts wheel directions', () => {
    const wheel: number[] = [];
    const result = filterMouseInput(
      `a${SGR_UP}b${SGR_DOWN}c${X10_UP}d${X10_DOWN}e`,
      direction => wheel.push(direction),
    );

    expect(result).toEqual({
      text: 'abcde',
      pending: '',
    });
    expect(wheel).toEqual([-1, 1, -1, 1]);
  });

  test('ignores wheel modifiers when determining direction', () => {
    const wheel: number[] = [];
    const result = filterMouseInput(
      [
        '\x1b[<68;1;1M',
        '\x1b[<73;1;1M',
        '\x1b[<81;1;1M',
      ].join(''),
      direction => wheel.push(direction),
    );

    expect(result).toEqual({ text: '', pending: '' });
    expect(wheel).toEqual([-1, 1, 1]);
  });

  test('does not emit wheel directions for pointer and horizontal events', () => {
    const wheel: number[] = [];
    const result = filterMouseInput(
      [
        '\x1b[<0;1;1M',
        '\x1b[<32;1;1M',
        '\x1b[<66;1;1M',
        '\x1b[<67;1;1M',
        '\x1b[<0;1;1m',
        '\x1b[M\x20\x21\x21',
      ].join(''),
      direction => wheel.push(direction),
    );

    expect(result).toEqual({ text: '', pending: '' });
    expect(wheel).toEqual([]);
  });

  test('passes non-mouse escape sequences through', () => {
    const wheel: number[] = [];
    const input = '\x1b[A\x1b[?1000h';
    const result = filterMouseInput(
      input,
      direction => wheel.push(direction),
    );

    expect(result).toEqual({ text: input, pending: '' });
    expect(wheel).toEqual([]);
  });

  test('holds every incomplete mouse prefix', () => {
    const prefixes = [
      '\x1b',
      '\x1b[',
      '\x1b[<',
      '\x1b[<64;10',
      '\x1b[M',
      '\x1b[M\x60',
    ];

    for (const prefix of prefixes) {
      expect(filterMouseInput(prefix, () => {})).toEqual({
        text: '',
        pending: prefix,
      });
    }
  });

  const sequences: readonly [string, string, -1 | 1][] = [
    ['SGR wheel up', SGR_UP, -1],
    ['SGR wheel down', SGR_DOWN, 1],
    ['X10 wheel up', X10_UP, -1],
    ['X10 wheel down', X10_DOWN, 1],
  ];

  for (const [name, sequence, direction] of sequences) {
    test(`reassembles ${name} at every byte boundary`, () => {
      const input = `a${sequence}b`;
      for (let split = 0; split <= input.length; split += 1) {
        const wheel: number[] = [];
        let pending = '';
        let text = '';
        for (const chunk of [
          input.slice(0, split),
          input.slice(split),
        ]) {
          const result = filterMouseInput(
            pending + chunk,
            value => wheel.push(value),
          );
          pending = result.pending;
          text += result.text;
        }

        expect({
          split,
          pending,
          text,
          wheel,
        }).toEqual({
          split,
          pending: '',
          text: 'ab',
          wheel: [direction],
        });
      }
    });
  }
});

describe('createMouseInput', () => {
  test('forwards terminal controls to the source stream', () => {
    const source = createSource();
    const calls: string[] = [];
    Object.assign(source, {
      setRawMode(mode: boolean) {
        calls.push(`raw:${mode}`);
        return this;
      },
      ref() {
        calls.push('ref');
        return this;
      },
      unref() {
        calls.push('unref');
        return this;
      },
    });
    const input = createMouseInput(source);
    try {
      expect(input.stdin.isTTY).toBe(true);
      expect(input.stdin.setRawMode(true)).toBe(input.stdin);
      expect(input.stdin.ref()).toBe(input.stdin);
      expect(input.stdin.unref()).toBe(input.stdin);
      expect(calls).toEqual(['raw:true', 'ref', 'unref']);
    } finally {
      input.dispose();
    }
  });

  test('reassembles mouse input split across stream chunks', async () => {
    const source = createSource();
    const input = createMouseInput(source);
    try {
      const output = collect(input);
      source.write('\x1b');
      await nextTurn();
      source.write('[<64;10;5M');
      await nextTurn();

      expect(output.text.join('')).toBe('');
      expect(output.wheel).toEqual([-1]);
    } finally {
      input.dispose();
    }
  });

  test('releases a standalone Escape key after the timeout', async () => {
    const source = createSource();
    const input = createMouseInput(source);
    try {
      const output = collect(input);
      source.write('\x1b');
      await Bun.sleep(80);

      expect(output.text.join('')).toBe('\x1b');
      expect(output.wheel).toEqual([]);
    } finally {
      input.dispose();
    }
  });

  test('preserves UTF-8 text split inside a character', async () => {
    const source = createSource();
    const input = createMouseInput(source);
    try {
      const output = collect(input);
      const bytes = Buffer.from('🙂');
      source.write(bytes.subarray(0, 2));
      await nextTurn();
      source.write(bytes.subarray(2));
      await nextTurn();

      expect(output.text.join('')).toBe('🙂');
    } finally {
      input.dispose();
    }
  });

  test('flushes an incomplete prefix when the stream ends', async () => {
    const source = createSource();
    const input = createMouseInput(source);
    try {
      const output = collect(input);
      const ended = new Promise(resolve => {
        input.stdin.once('end', resolve);
      });
      source.end('\x1b[<64;10');
      await ended;

      expect(output.text.join('')).toBe('\x1b[<64;10');
      expect(output.wheel).toEqual([]);
    } finally {
      input.dispose();
    }
  });

  test('stops forwarding input after disposal', async () => {
    const source = createSource();
    const input = createMouseInput(source);
    const output = collect(input);
    input.dispose();
    source.write(`${SGR_UP}text`);
    await nextTurn();

    expect(output.text.join('')).toBe('');
    expect(output.wheel).toEqual([]);
  });
});

function collect(input: MouseInput): {
  text: string[];
  wheel: number[];
} {
  const output = {
    text: [] as string[],
    wheel: [] as number[],
  };
  input.stdin.on('data', chunk => output.text.push(String(chunk)));
  input.events.on('wheel', direction => output.wheel.push(direction));
  return output;
}

function createSource(): NodeJS.ReadStream {
  const source = new PassThrough();
  Object.assign(source, {
    isTTY: true,
    setRawMode() {
      return this;
    },
    ref() {
      return this;
    },
    unref() {
      return this;
    },
  });
  return source as unknown as NodeJS.ReadStream;
}

function nextTurn(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}
