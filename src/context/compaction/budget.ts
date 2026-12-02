import type { CompactionConfig } from '../../model/types.ts';

export interface CompactionBudget {
  inputLimit: number;
  triggerAt: number;
  keepRecentMin: number;
  keepRecentTarget: number;
  summaryMaxTokens: number;
  safetyMarginTokens: number;
}

interface CompactionAllocation {
  summaryLimit: number;
  keepLimit: number;
}

export function getCompactionBudget({
  contextWindow,
  maxOutputTokens,
  config,
}: {
  contextWindow: number;
  maxOutputTokens: number;
  config: CompactionConfig;
}): CompactionBudget {
  const inputLimit = Math.floor(
    contextWindow * config.inputLimitRatio,
  );
  const triggerAt = Math.floor(Math.min(
    contextWindow * config.triggerRatio,
    contextWindow - maxOutputTokens - config.safetyMarginTokens,
  ));
  const keepRecentMin = Math.floor(
    contextWindow * config.keepRecentMinRatio,
  );
  const keepRecentTarget = Math.floor(
    contextWindow * config.keepRecentTargetRatio,
  );
  return {
    inputLimit,
    triggerAt,
    keepRecentTarget,
    keepRecentMin,
    summaryMaxTokens: config.summaryMaxTokens,
    safetyMarginTokens: config.safetyMarginTokens,
  };
}

export function allocateCompactionBudget({
  triggerAt,
  fixedTokens,
  keepRecentMin,
  summaryMaxTokens,
}: {
  triggerAt: number;
  fixedTokens: number;
  keepRecentMin: number;
  summaryMaxTokens: number;
}): CompactionAllocation {
  const available = triggerAt - fixedTokens;
  const summaryLimit = Math.max(
    0,
    Math.min(summaryMaxTokens, available - keepRecentMin),
  );
  const keepLimit = available - summaryLimit;
  if (summaryLimit <= 0) {
    throw new Error('No budget for a summary');
  }
  if (keepLimit < keepRecentMin) {
    throw new Error('No budget for retained context');
  }
  return { summaryLimit, keepLimit };
}
