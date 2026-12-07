import { describe, expect, test } from 'bun:test';
import { models } from '@/model/index.ts';
import { defaultEffort } from '@/model/params.ts';
import { configSchema } from '@/settings/schema.ts';
import { createState } from '@/settings/state.ts';

describe('createState', () => {
  test('uses persisted values directly', () => {
    const state = createState(configSchema.parse({
      activeModelId: 'glm-5.4',
      modelSettings: {
        'glm-5.4': {
          reasoningEffort: 'low',
        },
      },
      activePrompt: 'review',
      disabledTools: ['read_file', 'read_file'],
    }), models, {
      deepseek: 'missing',
      zhipu: 'configured',
    });

    expect(state.model.id).toBe('glm-5.4');
    expect(state.reasoningEffort).toBe('low');
    expect(state.prompt).toBe('review');
    expect(state.disabledTools).toBeInstanceOf(Set);
    expect([...state.disabledTools]).toEqual(['read_file']);
  });

  test('leaves missing reasoning effort unset', () => {
    const state = createState(configSchema.parse({}), models, {
      deepseek: 'missing',
      zhipu: 'configured',
    });

    expect(state.model).toBe(models[0]!);
    expect(state.reasoningEffort).toBeUndefined();
    expect(state.prompt).toBeUndefined();
    expect(state.disabledTools.size).toBe(0);
  });

  test('ignores a reasoning effort unsupported by the selected model', () => {
    const state = createState(configSchema.parse({
      activeModelId: 'deepseek-flash',
      modelSettings: {
        'deepseek-flash': {
          reasoningEffort: 'unsupported',
        },
      },
    }), models, {
      deepseek: 'missing',
      zhipu: 'missing',
    });

    expect(state.reasoningEffort).toBeUndefined();
  });

  test('preserves an explicit effort equal to the model default', () => {
    const state = createState(configSchema.parse({
      activeModelId: 'deepseek-flash',
      modelSettings: {
        'deepseek-flash': {
          reasoningEffort: 'high',
        },
      },
    }), models, {
      deepseek: 'missing',
      zhipu: 'missing',
    });

    expect(defaultEffort(state.model)).toBe('high');
    expect(state.reasoningEffort).toBe('high');
  });

  test('falls back from an unknown persisted model to the first catalog entry', () => {
    const state = createState(configSchema.parse({
      activeModelId: 'glm-5.3',
      modelSettings: {
        'glm-5.3': {
          reasoningEffort: 'max',
        },
      },
    }), models, {
      deepseek: 'configured',
      zhipu: 'configured',
    });

    expect(state.model.id).toBe('deepseek-flash');
    expect(state.reasoningEffort).toBeUndefined();
  });

  test('requires at least one model', () => {
    expect(() => createState(
      configSchema.parse({}),
      [],
      {},
    )).toThrow('At least one model is required');
  });
});
