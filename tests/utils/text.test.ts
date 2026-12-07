import { describe, expect, test } from 'bun:test';
import {
  getGraphemeLength,
  segmentGraphemes,
} from '@/utils/text.ts';

describe('text graphemes', () => {
  test('counts user-perceived characters', () => {
    expect(getGraphemeLength('')).toBe(0);
    expect(getGraphemeLength('中文')).toBe(2);
    expect(getGraphemeLength('😀')).toBe(1);
    expect(getGraphemeLength('e\u0301')).toBe(1);
    expect(getGraphemeLength('👨‍👩‍👧‍👦')).toBe(1);
  });

  test('segments text into grapheme clusters', () => {
    const text = 'a👨‍👩‍👧‍👦b';
    const segments = [...segmentGraphemes(text)]
      .map(({ segment }) => segment);

    expect(segments).toEqual(['a', '👨‍👩‍👧‍👦', 'b']);
  });
});
