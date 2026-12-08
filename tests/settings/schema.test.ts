import { describe, expect, test } from 'bun:test';
import { configSchema, secretsSchema } from '@/settings/schema.ts';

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
    expect(secretsSchema.parse({})).toEqual({
      version: 1,
      providers: {},
    });
  });

  test('normalizes disabled tool names into a unique sorted array', () => {
    const value = configSchema.parse({
      disabledTools: [
        ' read_file ',
        'read_directory',
        'read_file',
      ],
    });

    expect(value.disabledTools).toEqual([
      'read_directory',
      'read_file',
    ]);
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
    expect(() => configSchema.parse({
      activePrompt: null,
    })).toThrow();
    expect(() => configSchema.parse({
      activePrompt: '../bad',
    })).toThrow();
  });

  test('rejects empty reasoning effort and API keys', () => {
    expect(() => configSchema.parse({
      modelSettings: {
        model: { reasoningEffort: '' },
      },
    })).toThrow();
    expect(() => secretsSchema.parse({
      providers: {
        deepseek: { apiKey: ' ' },
      },
    })).toThrow();
  });

  test('normalizes API keys', () => {
    const value = secretsSchema.parse({
      providers: {
        deepseek: { apiKey: '  secret-key  ' },
      },
    });

    expect(value.providers.deepseek?.apiKey).toBe('secret-key');
  });

  test('rejects unsupported provider credential fields', () => {
    expect(() => secretsSchema.parse({
      providers: {
        deepseek: {
          apiKey: 'key',
          token: 'unsupported',
        },
      },
    })).toThrow();
  });
});
