import type { Model } from './types.ts';

const compaction = {
  inputLimitRatio: 0.05,
  triggerRatio: 0.9,
  keepRecentMinRatio: 0.03,
  keepRecentTargetRatio: 0.05,
  summaryMaxTokens: 8_192,
  summaryReasoningEffort: 'none',
  safetyMarginTokens: 4_096,
};

export const models: Model[] = [
  {
    id: 'deepseek-flash',
    name: 'DeepSeek Flash',
    providerId: 'deepseek',
    contextWindow: 1_000_000,
    reasoningEfforts: ['none', 'low', 'high', 'max'],
    params: {
      max_output_tokens: 16_384,
      reasoning: {
        effort: 'high',
      },
    },
    compaction,
  },
  {
    id: 'deepseek-v4-pro',
    name: 'DeepSeek Pro',
    providerId: 'deepseek',
    contextWindow: 1_000_000,
    reasoningEfforts: ['none', 'low', 'high', 'max'],
    params: {
      max_output_tokens: 16_384,
      reasoning: {
        effort: 'high',
      },
    },
    compaction,
  },
  {
    id: 'glm-5.4',
    name: 'GLM-5.4',
    providerId: 'zhipu',
    contextWindow: 1_000_000,
    reasoningEfforts: ['low', 'high', 'max'],
    params: {
      max_output_tokens: 16_384,
      reasoning: {
        effort: 'max',
      },
    },
    compaction: {
      ...compaction,
      summaryReasoningEffort: 'low',
    },
  },
];

/**
 * 按模型 ID 查找模型，不存在时返回 undefined
 */
export function findModel(id: string): Model | undefined {
  return models.find(model => model.id === id);
}

/**
 * 按模型 ID 返回模型，不存在时抛出错误
 */
export function requireModel(id: string): Model {
  const model = findModel(id);
  if (!model) {
    throw new Error(`Unknown model: ${id}`);
  }
  return model;
}
