import { describe, expect, test } from 'bun:test';
import { formatDuration } from '@/utils/duration.ts';

describe('formatDuration', () => {
  test('uses milliseconds, precise seconds, and rounded seconds', () => {
    expect(formatDuration(42)).toBe('42 ms');
    expect(formatDuration(1_250)).toBe('1.3s');
    expect(formatDuration(12_600)).toBe('13s');
  });
});
