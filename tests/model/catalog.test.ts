import { describe, expect, test } from 'bun:test';
import {
  findModel,
  models,
  requireModel,
} from '@/model/models.ts';
import { createProviderClient } from '@/model/client.ts';
import {
  buildModelParams,
  defaultEffort,
} from '@/model/params.ts';
import {
  providers,
  requireProvider,
} from '@/model/registry.ts';

describe('model catalog', () => {
  test('maps every model to a registered provider', () => {
    const providerIds = new Set(providers.map(provider => provider.id));
    const modelIds = new Set(models.map(model => model.id));

    for (const model of models) {
      expect(providerIds.has(model.providerId)).toBe(true);
    }
    expect(modelIds.size).toBe(models.length);
    expect(providerIds.size).toBe(providers.length);
    expect([...providerIds]).toEqual(['deepseek', 'zhipu']);
  });

  test('keeps provider identities and adapters explicit', () => {
    const deepseek = requireProvider('deepseek');
    const zhipu = requireProvider('zhipu');

    expect(deepseek.api).toBe('responses');
    expect(zhipu.api).toBe('responses');
    expect(deepseek.adapter).not.toBe(zhipu.adapter);
    expect(deepseek.baseURL).toBe('https://api.deepseek.com');
    expect(zhipu.baseURL).toBe(
      'https://open.bigmodel.cn/api/v1',
    );
  });

  test('exposes the current model defaults', () => {
    const flash = requireModel('deepseek-flash');
    const glm = requireModel('glm-5.4');

    expect(defaultEffort(flash)).toBe('high');
    expect(defaultEffort(glm)).toBe('max');
    expect(glm.params.max_output_tokens).toBe(16_384);
    expect(glm.compaction.summaryReasoningEffort).toBe('low');
    expect(flash.compaction.inputLimitRatio).toBe(0.05);
  });

  test('locks the current model identifiers and context limits', () => {
    expect(models.map(model => model.id)).toEqual([
      'deepseek-flash',
      'deepseek-v4-pro',
      'glm-5.4',
    ]);
    expect(requireModel('deepseek-flash').contextWindow).toBe(1_000_000);
    expect(requireModel('deepseek-v4-pro').contextWindow).toBe(1_000_000);
    expect(requireModel('glm-5.4').contextWindow).toBe(1_000_000);
    expect(requireModel('deepseek-flash').params.max_output_tokens)
      .toBe(16_384);
  });

  test('finds models without throwing', () => {
    expect(findModel('glm-5.4')).toBe(requireModel('glm-5.4'));
    expect(findModel('missing')).toBeUndefined();
  });

  test('rejects unknown models and providers', () => {
    expect(() => requireModel('missing'))
      .toThrow('Unknown model: missing');
    expect(() => requireProvider('missing'))
      .toThrow('Unknown provider: missing');
  });

  test('constructs clients from registered provider configuration', () => {
    const client = createProviderClient(
      'zhipu',
      'test-key',
      {
        fetch: async () => new Response('{}'),
      },
    );

    expect(client.endpoint).toBe(
      'https://open.bigmodel.cn/api/v1/responses',
    );
  });

  test('rejects unknown providers when constructing clients', () => {
    expect(() => createProviderClient('missing', 'test-key'))
      .toThrow('Unknown provider: missing');
  });
});

describe('model params', () => {
  test('copies defaults without sharing the catalog object', () => {
    const model = requireModel('deepseek-flash');
    const params = buildModelParams(model);

    expect(params).toEqual(model.params);
    expect(params).not.toBe(model.params);
    expect(params.reasoning).not.toBe(model.params.reasoning);
  });

  test('overrides reasoning without mutating the catalog', () => {
    const model = requireModel('deepseek-flash');
    const params = buildModelParams(model, 'low');

    expect(params.reasoning).toEqual({ effort: 'low' });
    expect(model.params.reasoning).toEqual({ effort: 'high' });
  });

  test('rejects efforts unsupported by the model', () => {
    const model = requireModel('glm-5.4');

    expect(() => buildModelParams(model, 'none'))
      .toThrow('Unsupported reasoning effort: none');
  });

  test('falls back to the first declared effort when defaults are absent', () => {
    const model = requireModel('deepseek-flash');
    const custom = {
      ...model,
      params: {
        max_output_tokens: 1_024,
      },
    };
    const empty = {
      ...custom,
      reasoningEfforts: [] as string[],
    };

    expect(defaultEffort(custom)).toBe('none');
    expect(defaultEffort(empty)).toBe('none');
  });
});
