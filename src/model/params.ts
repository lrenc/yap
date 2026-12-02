import type { Model, ModelParams } from './types.ts';

/**
 * 返回模型声明的默认推理强度
 */
export function defaultEffort(model: Model): string {
  return model.params.reasoning?.effort
    ?? model.reasoningEfforts[0]
    ?? 'none';
}

/**
 * 构造与模型目录隔离的请求参数副本
 */
export function buildModelParams(
  model: Model,
  effort?: string,
): ModelParams {
  if (effort === undefined) {
    return structuredClone(model.params);
  }
  if (!model.reasoningEfforts.includes(effort)) {
    throw new Error(`Unsupported reasoning effort: ${effort}`);
  }
  return {
    ...structuredClone(model.params),
    reasoning: {
      ...model.params.reasoning,
      effort,
    },
  };
}
