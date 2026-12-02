import { createHash } from 'node:crypto';
import { buildModelParams } from '../model/params.ts';
import type {
  ResponseCreateParams,
  ResponseInputItem,
} from '../model/api/responses/types.ts';
import type {
  RequestInfo,
  RunConfigSnapshot,
} from './types.ts';

export function captureRunConfig(
  config: RunConfigSnapshot,
): RunConfigSnapshot {
  const { client, ...model } = config.model;
  return {
    ...config,
    model: {
      ...structuredClone(model),
      client,
    },
    tools: [...config.tools],
  };
}

export function buildRequest(
  config: RunConfigSnapshot,
  input: ResponseInputItem[],
): ResponseCreateParams {
  const { model, instructions, reasoningEffort } = config;
  return {
    ...buildModelParams(model, reasoningEffort),
    model: model.id,
    instructions,
    input,
    tools: config.tools.map(tool => ({
      type: 'function',
      name: tool.name,
      description: tool.description,
      parameters: structuredClone(tool.parameters),
      strict: true,
    })),
    store: false,
    parallel_tool_calls: false,
  };
}

/**
 * 捕获一次请求中不包含输入正文的稳定元数据
 */
export function captureRequest(
  params: ResponseCreateParams,
  {
    endpoint,
    contextStart,
    hasExtraInput,
  }: {
    endpoint: string;
    contextStart: number;
    hasExtraInput: boolean;
  },
): {
  params: ResponseCreateParams;
  request: RequestInfo;
} {
  const { input, ...requestParams } = params;
  const snapshot = structuredClone(requestParams);
  const { model, ...fixed } = snapshot;
  const request: RequestInfo = {
    model,
    endpoint,
    signature: createHash('sha256')
      .update(JSON.stringify(fixed))
      .digest('hex'),
    contextStart,
    hasExtraInput,
  };
  return {
    params: {
      ...snapshot,
      input,
    },
    request,
  };
}
