import { describe, expect, test } from 'bun:test';
import { PassThrough } from 'node:stream';
import {
  resolveTheme,
  darkTheme,
  lightTheme,
} from '@/cli/theme/index.ts';
import {
  detectTheme,
  parseBackground,
  parseColorFgBg,
} from '@/terminal/detect.ts';

describe('terminal appearance detection', () => {
  test('classifies OSC background colors', () => {
    expect(parseBackground(
      '\x1b]11;rgb:f7f7/f7f7/f7f7\x1b\\',
    )).toBe('light');
    expect(parseBackground(
      '\x1b]11;rgb:1818/1818/1818\x07',
    )).toBe('dark');
  });

  test('falls back to COLORFGBG', () => {
    expect(parseColorFgBg('15;0')).toBe('dark');
    expect(parseColorFgBg('0;15')).toBe('light');
    expect(resolveTheme(undefined, {
      COLORFGBG: '0;15',
    })).toBe(lightTheme);
    expect(resolveTheme(undefined, {
      COLORFGBG: '15;0',
    })).toBe(darkTheme);
  });

  test('queries the terminal and preserves unrelated input', async () => {
    const input = new PassThrough();
    let output = '';
    const terminal = {
      write(value: string) {
        output += value;
        setImmediate(() => input.write(
          '\x1b]11;rgb:f7f7/f7f7/f7f7\x1b\\typed',
        ));
        return true;
      },
    };

    const kind = await detectTheme(
      input as unknown as NodeJS.ReadStream,
      terminal as unknown as NodeJS.WriteStream,
      30,
      {},
    );

    expect(output).toBe('\x1b]11;?\x1b\\');
    expect(kind).toBe('light');
    expect(await readRest(input)).toBe('typed');
  });
});

async function readRest(input: PassThrough): Promise<string> {
  return new Promise(resolve => {
    input.once('data', chunk => resolve(chunk.toString()));
    input.resume();
  });
}
