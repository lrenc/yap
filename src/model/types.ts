import type {
  ResponseCreateParams,
  ResponsesClient,
  ResponsesAdapter,
} from './api/responses/types.ts';

export type ApiName = 'responses';

export type ModelParams = Pick<
  ResponseCreateParams,
  'include' | 'reasoning' | 'tool_choice'
> & {
  max_output_tokens: number;
};

export interface CompactionConfig {
  inputLimitRatio: number;
  triggerRatio: number;
  keepRecentMinRatio: number;
  keepRecentTargetRatio: number;
  summaryMaxTokens: number;
  summaryReasoningEffort?: string;
  safetyMarginTokens: number;
}

export interface Model {
  id: string;
  name: string;
  providerId: string;
  contextWindow: number;
  reasoningEfforts: readonly string[];
  params: ModelParams;
  compaction: CompactionConfig;
}

/**
 * 当前运行解析出的模型配置
 */
export interface AgentModel extends Omit<Model, 'params'> {
  api: ApiName;
  client: ResponsesClient;
  params: ModelParams;
}

export interface Provider {
  id: string;
  name: string;
  baseURL: string;
  api: ApiName;
  adapter: ResponsesAdapter;
}

export interface ModelIdentity {
  providerId: string;
  api: ApiName;
  modelId: string;
}
