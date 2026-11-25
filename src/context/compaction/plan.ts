import type { TokenUsageManager } from '../usage/manager.ts';
import type { HistoryEntry } from '../types.ts';

export function planCompaction({
  tokenUsage,
  history,
  boundaries,
  requiredStart,
  keepRecentTokens,
  keepLimit,
}: {
  tokenUsage: TokenUsageManager;
  history: HistoryEntry[];
  boundaries: number[];
  requiredStart: number | undefined;
  keepRecentTokens: number;
  keepLimit: number;
}): {
  prefix: HistoryEntry[];
  keepFrom: number;
} {
  if (keepLimit <= 0) {
    throw new Error('No budget for recent history');
  }
  const contextStart = boundaries[0];
  if (
    contextStart === undefined
    || requiredStart === undefined
    || requiredStart <= contextStart
  ) {
    throw new Error('No history prefix to compact');
  }

  let keepFrom = history.length;
  let keptTokens = 0;
  for (let i = boundaries.length - 1; i > 0; i --) {
    const start = boundaries[i];
    if (start === undefined || start < contextStart || start >= keepFrom) {
      throw new Error('Invalid history boundary');
    }
    const unitTokens = tokenUsage.estimateEntries(
      history.slice(start, keepFrom),
    );
    if (keptTokens + unitTokens > keepLimit) {
      if (start >= requiredStart) {
        throw new Error(
          'Required recent history exceeds compaction budget'
        );
      }
      break;
    }
    keptTokens += unitTokens;
    keepFrom = start;
    if (
      start <= requiredStart
      && keptTokens >= keepRecentTokens
    ) {
      break;
    }
  }
  return {
    prefix: history.slice(contextStart, keepFrom),
    keepFrom,
  };
}
