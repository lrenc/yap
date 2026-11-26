import type {
  ResponseCreateParams,
  ResponsesAdapter,
  ResponsesClient,
} from './api/responses/types.ts';

export type ApiName = 'responses';

export type AgentModelParams = Pick<
  ResponseCreateParams,
  'include' | 'tool_choice' | 'reasoning'
> & {
  max_output_tokens: number;
};

export interface AgentModel {
  id: string;
  providerId: string;
  api: ApiName;
  client: ResponsesClient;
  contextWindow: number;
  readonly reasoningEfforts: readonly string[];
  params: AgentModelParams;
}

export interface Provider {
  readonly id: string;
  readonly name: string;
  readonly baseURL: string;
  readonly api: ApiName;
  readonly adapter: ResponsesAdapter;
}

export interface Model extends Omit<AgentModel, 'api' | 'client'> {
  readonly name: string;
}

export interface ModelIdentity {
  readonly providerId: string;
  readonly api: ApiName;
  readonly modelId: string;
}

export interface ModelSelection {
  modelId: string;
  reasoningEffort?: string | undefined;
}
