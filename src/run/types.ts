import type {
  FunctionCall,
  ResponseOutputItem,
  ResponsesResponse,
  ResponseUsage,
} from '@/model/api/responses/types.ts';
import type {
  AgentModel,
  ModelIdentity,
} from '@/model/types.ts';
import type { Tool, ToolDiff } from '@/tools/types.ts';

export interface RequestInfo {
  model: string;
  endpoint: string;
  signature: string;
  contextStart: number;
  hasExtraInput: boolean;
}

export type HistoryEntry =
  | {
    type: 'user';
    content: string;
  }
  | {
    type: 'response';
    source: ModelIdentity;
    output: ResponseOutputItem[];
    usage?: ResponseUsage | null;
    request?: RequestInfo;
  }
  | {
    type: 'tool';
    call: FunctionCall;
    output: string;
  };

export interface RunConfigSnapshot {
  model: AgentModel;
  instructions: string;
  tools: readonly Tool[];
  reasoningEffort?: string | undefined;
}

export type RunConfigResolver = (
  signal: AbortSignal,
) => RunConfigSnapshot | Promise<RunConfigSnapshot>;

export interface RunOptions {
  signal?: AbortSignal;
}

export interface ToolOutcome {
  status: 'completed' | 'error' | 'skipped';
  output: string;
  details?: unknown;
}

export interface ToolArg {
  key: string;
  value: string;
}

export interface ToolSummary {
  target?: string;
  args: readonly ToolArg[];
  facts: readonly string[];
  bytes: number;
  diff?: ToolDiff;
  hideDuration?: boolean;
}

export type AgentTextPart =
  | { type: 'outputText'; text: string }
  | { type: 'refusal'; refusal: string };

export interface AgentResult {
  stopReason:
    | 'completed'
    | 'interrupted'
    | 'stalled'
    | 'cancelled'
    | 'error';
  response: ResponsesResponse | null;
  turns: number;
  error?: unknown;
}

export type AgentEvent =
  | {
    type: 'contextUsage';
    tokens: number;
  }
  | {
    type: 'compactionStart';
    startedAt: number;
  }
  | {
    type: 'compactionEnd';
    status: 'completed' | 'cancelled' | 'error';
  }
  | {
    type: 'turnStart';
    turn: number;
    modelId: string;
    startedAt: number;
    reasoningEffort?: string | undefined;
  }
  | {
    type: 'textDelta';
    turn: number;
    delta: string;
  }
  | {
    type: 'refusalDelta';
    turn: number;
    delta: string;
  }
  | {
    type: 'textDone';
    turn: number;
    text: string;
    parts?: AgentTextPart[];
  }
  | {
    type: 'toolStart';
    call: FunctionCall;
    startedAt: number;
    info: ToolSummary;
  }
  | {
    type: 'toolDurationStart';
    call: FunctionCall;
    startedAt: number;
  }
  | {
    type: 'toolDurationEnd';
    call: FunctionCall;
    durationMs: number;
  }
  | ({
    type: 'toolEnd';
    call: FunctionCall;
    durationMs?: number;
    info: ToolSummary;
  } & ToolOutcome)
  | {
    type: 'done';
    result: AgentResult;
  };
