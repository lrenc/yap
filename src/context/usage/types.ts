import type {
  ResponseCreateParams,
  ResponseInputItem,
  FunctionTool,
} from '../../model/provider/openai/types.ts';
import type { HistoryEntry, RequestInfo } from '../types.ts';

export type TokenUsageRequest = Pick<
  ResponseCreateParams,
  'instructions' | 'tools' | 'input'
>;

export type TokenUsageItem = ResponseInputItem | FunctionTool;

export interface CalibrationInput {
  history: readonly HistoryEntry[];
  contextStart: number;
  request: RequestInfo;
}

export interface ContextEstimateInput extends CalibrationInput {
  params: ResponseCreateParams;
}
