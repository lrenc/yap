import { describe, expect, test } from 'bun:test';
import {
  createLineBreakMatcher,
  lineBreakCount,
  lineCount,
  splitTextLines,
  stripLineEnding,
} from '@/tools/internal/textLines.ts';

describe('text lines', () => {
  test('counts LF, CRLF, and CR consistently', () => {
    expect(lineCount('')).toBe(0);
    expect(lineCount('one')).toBe(1);
    expect(lineCount('one\ntwo\n')).toBe(2);
    expect(lineCount('one\r\ntwo\r\n')).toBe(2);
    expect(lineCount('one\rtwo\r')).toBe(2);
    expect(lineBreakCount('one\r\ntwo\rthree')).toBe(2);
  });

  test('splits and strips original line endings', () => {
    expect(splitTextLines('one\r\ntwo\rthree\n')).toEqual([
      'one\r\n',
      'two\r',
      'three\n',
    ]);
    expect(stripLineEnding('one\r\n')).toBe('one');
    expect(stripLineEnding('two\r')).toBe('two');
    expect(stripLineEnding('three\n')).toBe('three');
  });

  test('creates independent matchers', () => {
    const first = createLineBreakMatcher();
    first.lastIndex = 1;
    const second = createLineBreakMatcher();

    expect(second.lastIndex).toBe(0);
    expect([...'one\ntwo'.matchAll(second)].map(match => match[0]))
      .toEqual(['\n']);
  });
});
