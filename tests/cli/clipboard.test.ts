import { describe, expect, test } from 'bun:test';
import { copyToClipboard } from '@/cli/clipboard.ts';

describe('copyToClipboard', () => {
  test('uses pbcopy on macOS', async () => {
    const calls: string[] = [];

    await copyToClipboard('hello', {
      platform: 'darwin',
      run: async (command, _args, text) => {
        calls.push(`${command}:${text}`);
        return true;
      },
      write: () => {
        throw new Error('OSC 52 should not be used');
      },
    });

    expect(calls).toEqual(['pbcopy:hello']);
  });

  test('falls back to OSC 52 when no clipboard command succeeds', async () => {
    let written = '';

    await copyToClipboard('你好', {
      platform: 'linux',
      env: {},
      run: async () => false,
      write: text => {
        written = text;
        return true;
      },
    });

    expect(written).toBe(
      `\x1b]52;c;${Buffer.from('你好').toString('base64')}\x07`,
    );
  });

  test('tries the next Linux clipboard command after a failure', async () => {
    const calls: string[] = [];

    await copyToClipboard('text', {
      platform: 'linux',
      env: { DISPLAY: ':0' },
      run: async command => {
        calls.push(command);
        return command === 'xclip';
      },
      write: () => {
        throw new Error('OSC 52 should not be used');
      },
    });

    expect(calls).toEqual(['xclip']);
  });

  test('uses clip on Windows', async () => {
    const calls: string[] = [];

    await copyToClipboard('hello', {
      platform: 'win32',
      run: async (command, args, text) => {
        calls.push(`${command}:${args.join(',')}:${text}`);
        return true;
      },
    });

    expect(calls).toEqual(['clip::hello']);
  });

  test('tries every configured Linux clipboard provider in order', async () => {
    const calls: string[] = [];

    await copyToClipboard('text', {
      platform: 'linux',
      env: {
        TERMUX_VERSION: '1',
        WAYLAND_DISPLAY: 'wayland-0',
        DISPLAY: ':0',
      },
      run: async (command, args) => {
        calls.push(`${command}:${args.join(',')}`);
        return false;
      },
      write: () => true,
    });

    expect(calls).toEqual([
      'termux-clipboard-set:',
      'wl-copy:--type,text/plain',
      'xclip:-selection,clipboard',
      'xsel:--clipboard,--input',
    ]);
  });
});
