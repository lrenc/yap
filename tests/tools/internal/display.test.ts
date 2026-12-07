import { describe, expect, test } from 'bun:test';
import {
  booleanDetail,
  detailValue,
  hasKey,
  numberDetail,
  stringArg,
} from '@/tools/internal/display.ts';

describe('display value helpers', () => {
  test('read values only when the key has the expected type', () => {
    expect(stringArg({ command: 'pwd' }, 'command')).toBe('pwd');
    expect(stringArg({ command: 1 }, 'command')).toBeUndefined();
    expect(numberDetail({ exitCode: 0 }, 'exitCode')).toBe(0);
    expect(numberDetail({ exitCode: '0' }, 'exitCode')).toBeUndefined();
    expect(booleanDetail({ limitReached: true }, 'limitReached')).toBe(true);
    expect(detailValue({ created: false }, 'created')).toBe(false);
  });

  test('treats non-object values as having no display details', () => {
    expect(stringArg(null, 'command')).toBeUndefined();
    expect(numberDetail([], 'exitCode')).toBeUndefined();
    expect(hasKey('value', 'length')).toBe(false);
  });
});
