import type { ResponseInputItem } from '../../model/api/responses/types.ts';

export interface CompactionPlan {
  historyLength: number;
  contextStart: number;
  turnStart: number;
  previousSummary: string;
  keepFrom: number;
  prefix: ResponseInputItem[];
  turnPrefix: ResponseInputItem[];
  isSplitTurn: boolean;
}

export type CompactionResult =
  | { status: 'completed' }
  | {
    status: 'cancelled' | 'error';
    error: unknown;
  };
