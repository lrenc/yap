import { describe, expect, test } from 'bun:test';
import {
  formatElapsed,
  mixColor,
} from '@/cli/components/chat/activity.tsx';

describe('activity display', () => {
  test('formats elapsed time with useful units', () => {
    expect(formatElapsed(0)).toBe('0s');
    expect(formatElapsed(1_999)).toBe('1s');
    expect(formatElapsed(65_000)).toBe('1m 05s');
    expect(formatElapsed(3_661_000)).toBe('1h 01m');
  });

  test('mixes hex colors and falls back for non-hex values', () => {
    expect(mixColor('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixColor('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mixColor('gray', 'blue', 0.75)).toBe('blue');
  });
});
