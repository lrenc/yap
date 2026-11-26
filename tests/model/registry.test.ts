import { describe, expect, test } from 'bun:test';
import { models } from '../../src/model/catalog.ts';
import { deepseek } from '../../src/model/providers/deepseek.ts';
import { zhipu } from '../../src/model/providers/zhipu.ts';
import { providers } from '../../src/model/registry.ts';

describe('provider registry', () => {
  test('composes provider integrations without name dispatch', () => {
    expect(providers).toEqual([deepseek, zhipu]);
    expect(deepseek.adapter).not.toBe(zhipu.adapter);
  });

  test('offers the Zhipu model and reasoning settings', () => {
    expect(models.find(model => model.providerId === 'zhipu')).toEqual({
      id: 'glm-5.3',
      name: 'GLM-5.3',
      providerId: 'zhipu',
      contextWindow: 1_000_000,
      reasoningEfforts: ['low', 'high', 'max'],
      params: {
        max_output_tokens: 131_072,
        reasoning: { effort: 'max' },
      },
    });
  });
});
