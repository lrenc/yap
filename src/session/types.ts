import type { RunConfigResolver } from '../run/types.ts';
import type { AgentEvent } from '../run/types.ts';

export interface SessionOptions {
  id?: number;
  resolveRunConfig: RunConfigResolver;
  allocateRunId?: () => number;
}

export interface SessionRun {
  runId: number;
  stream: AsyncIterableIterator<AgentEvent>;
}
