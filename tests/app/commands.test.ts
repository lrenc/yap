import { describe, expect, test } from 'bun:test';
import {
  isCommandPrefix,
  match,
  panel,
  parse,
} from '@/app/commands.ts';

describe('app commands', () => {
  test('parses known commands and preserves messages', () => {
    expect(parse('/config')).toEqual({
      type: 'command',
      name: '/config',
    });
    expect(parse('//config')).toEqual({
      type: 'message',
      text: '/config',
    });
    expect(panel('/model')).toEqual({ type: 'model' });
    expect(panel('/tools')).toEqual({ type: 'tools' });
  });

  test('suggests commands without treating escaped input as commands', () => {
    expect(match('/').map(command => command.name)).toEqual([
      '/config',
      '/model',
      '/new',
      '/prompt',
      '/tools',
    ]);
    expect(match('/m')).toEqual([
      {
        name: '/model',
        text: 'Select a model',
      },
    ]);
    expect(match('/t')).toEqual([
      {
        name: '/tools',
        text: 'Manage tools',
      },
    ]);
    expect(isCommandPrefix('/m')).toBe(true);
    expect(isCommandPrefix('message')).toBe(false);
    expect(isCommandPrefix('/message text')).toBe(false);
    expect(isCommandPrefix('//model')).toBe(false);
    expect(match('//m')).toEqual([]);
  });
});
