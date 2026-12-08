import { describe, expect, test } from 'bun:test';
import {
  getColorFgBg,
  getPlatform,
  hasWaylandDisplay,
  hasX11Display,
  isAppleTerminal,
  isColorEnabled,
  isDumbTerminal,
  isMacOS,
  isSshSession,
  isTermux,
  isWindows,
} from '@/utils/env.ts';

describe('environment helpers', () => {
  test('identifies supported desktop platforms', () => {
    expect(getPlatform()).toBe(process.platform);
    expect(isWindows('win32')).toBe(true);
    expect(isWindows('darwin')).toBe(false);
    expect(isMacOS('darwin')).toBe(true);
    expect(isMacOS('linux')).toBe(false);
  });

  test('reads terminal identity from the provided environment', () => {
    expect(isAppleTerminal({ TERM_PROGRAM: 'Apple_Terminal' })).toBe(true);
    expect(isAppleTerminal({ TERM_PROGRAM: 'iTerm.app' })).toBe(false);
    expect(isDumbTerminal({ TERM: 'dumb' })).toBe(true);
    expect(isDumbTerminal({ TERM: 'xterm-256color' })).toBe(false);
    expect(getColorFgBg({ COLORFGBG: '15;0' })).toBe('15;0');
    expect(getColorFgBg({})).toBeUndefined();
  });

  test('applies color and SSH environment preferences', () => {
    expect(isColorEnabled({})).toBe(true);
    expect(isColorEnabled({ NO_COLOR: '1' })).toBe(false);
    expect(isColorEnabled({ FORCE_COLOR: '0' })).toBe(false);
    expect(isSshSession({})).toBe(false);
    expect(isSshSession({ SSH_TTY: '/dev/pts/1' })).toBe(true);
  });

  test('detects clipboard session environments', () => {
    expect(isTermux({ TERMUX_VERSION: '1' })).toBe(true);
    expect(isTermux({})).toBe(false);
    expect(hasWaylandDisplay({ WAYLAND_DISPLAY: 'wayland-0' })).toBe(true);
    expect(hasWaylandDisplay({})).toBe(false);
    expect(hasX11Display({ DISPLAY: ':0' })).toBe(true);
    expect(hasX11Display({})).toBe(false);
  });
});
