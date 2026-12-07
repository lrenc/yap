import { describe, expect, test } from 'bun:test';
import { MAX_OUTPUT_BYTES } from '@/tools/internal/limits.ts';
import {
  appendBounded,
  truncateLines,
  truncateUtf8,
  truncateWithNotice,
} from '@/tools/internal/truncate.ts';

describe('truncateUtf8', () => {
  test('does not split a multibyte character at the byte limit', () => {
    expect(truncateUtf8('a你b', 4)).toBe('a你');
    expect(truncateUtf8('a你b', 3)).toBe('a');
  });

  test('returns an empty string for a non-positive limit', () => {
    expect(truncateUtf8('content', 0)).toBe('');
  });
});

describe('appendBounded', () => {
  test('appends as much of the chunk as fits without splitting UTF-8', () => {
    expect(appendBounded('a', '你b', 4)).toBe('a你');
    expect(appendBounded('full', 'ignored', 4)).toBe('full');
  });
});

describe('truncateWithNotice', () => {
  test('reserves room for the notice suffix', () => {
    expect(truncateWithNotice('abcdef', 'saved', 10))
      .toBe('a\n\n[saved]');
  });

  test('keeps the notice when the suffix fills the limit', () => {
    expect(truncateWithNotice('abcdef', '12345678', 10))
      .toBe('[12345678]');
  });
});

describe('truncateLines', () => {
  test('applies start and limit while preserving line endings', () => {
    expect(truncateLines(['a\n', 'b\n', 'c\n'], {
      start: 1,
      limit: 1,
    })).toEqual({
      content: 'b\n',
      lineCount: 1,
      byteLimitReached: false,
    });
  });

  test('stops before a line that would exceed the byte limit', () => {
    const first = 'a'.repeat(MAX_OUTPUT_BYTES / 2);
    const second = 'b'.repeat(MAX_OUTPUT_BYTES / 2 + 1);

    expect(truncateLines([first, second], { limit: 2 })).toEqual({
      content: first,
      lineCount: 1,
      byteLimitReached: true,
    });
  });
});
