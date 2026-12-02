import { describe, expect, test } from 'bun:test';
import { configSchema, secretSchema } from '@/settings/schema.ts';

describe('settings schema', () => {
  test('accepts the persisted config format', () => {
    const value = configSchema.parse({
      version: 1,
      activeModelId: 'deepseek-flash',
      modelSettings: {
        'deepseek-flash': {
          reasoningEffort: 'high',
        },
      },
      activePrompt: 'review',
      disabledTools: ['read_file'],
    });

    expect(value.activeModelId).toBe('deepseek-flash');
    expect(value.activePrompt).toBe('review');
    expect(value.disabledTools).toEqual(['read_file']);
  });

  test('provides defaults without catalog knowledge', () => {
    expect(configSchema.parse({})).toEqual({
      version: 1,
      modelSettings: {},
      disabledTools: [],
    });
    expect(secretSchema.parse({})).toEqual({
      version: 1,
      providers: {},
    });
  });

  test('rejects unknown fields and malformed tool names', () => {
    expect(() => configSchema.parse({
      unknown: true,
    })).toThrow();
    expect(() => configSchema.parse({
      disabledTools: [''],
    })).toThrow();
    expect(() => configSchema.parse({
      activePrompt: 42,
    })).toThrow();
  });

  test('rejects unknown provider secret fields', () => {
    expect(() => secretSchema.parse({
      providers: {
        deepseek: {
          apiKey: 'key',
          token: 'unsupported',
        },
      },
    })).toThrow();
  });
});
