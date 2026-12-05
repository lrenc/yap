import type { CompactionConfig } from '@/model/types.ts';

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

/**
 * 根据模型上下文窗口和压缩配置计算整体预算
 */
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

/**
 * 在固定开销之外分配摘要和最近上下文的 token 预算
 */
export function splitCompactionBudget({
  totalLimit,
  keepRecentMin,
  fixedTokens,
  summaryMaxTokens,
}: {
  totalLimit: number;
  keepRecentMin: number;
  fixedTokens: number;
  summaryMaxTokens: number;
}): CompactionAllocation {
  const available = totalLimit - fixedTokens;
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
