import { describe, expect, test } from 'bun:test';
import { isValidName } from '@/prompt/validate.ts';

describe('isValidName', () => {
  test('limits names by grapheme length', () => {
    const family = '👨‍👩‍👧‍👦';

    expect(isValidName(family.repeat(16))).toBe(true);
    expect(isValidName(family.repeat(17))).toBe(false);
  });
});
