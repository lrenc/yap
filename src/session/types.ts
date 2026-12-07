import type { RunConfigResolver, AgentEvent } from '@/run/types.ts';

export interface SessionOptions {
  id?: number;
  resolveRunConfig: RunConfigResolver;
  allocateRunId?: () => number;
}

export interface SessionRun {
  runId: number;
  stream: AsyncIterableIterator<AgentEvent>;
}
