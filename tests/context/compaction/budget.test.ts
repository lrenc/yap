import { describe, expect, test } from 'bun:test';
import {
  allocateCompactionBudget,
  getCompactionBudget,
} from '@/context/compaction/budget.ts';
import { requireModel } from '@/model/models.ts';
import type { CompactionConfig } from '@/model/types.ts';

const config: CompactionConfig = {
  inputLimitRatio: 0.05,
  triggerRatio: 0.9,
  keepRecentMinRatio: 0.03,
  keepRecentTargetRatio: 0.05,
  summaryMaxTokens: 8_192,
  safetyMarginTokens: 4_096,
};

describe('compaction budget', () => {
  test('uses the ninety percent trigger when output fits', () => {
    const budget = getCompactionBudget({
      contextWindow: 1_000_000,
      maxOutputTokens: 16_384,
      config: {
        ...config,
        safetyMarginTokens: 0,
      },
    });

    expect(budget).toEqual({
      inputLimit: 50_000,
      triggerAt: 900_000,
      keepRecentMin: 30_000,
      keepRecentTarget: 50_000,
      summaryMaxTokens: 8_192,
      safetyMarginTokens: 0,
    });
  });

  test('reserves the model output budget before triggering', () => {
    const model = requireModel('glm-5.4');
    const budget = getCompactionBudget({
      contextWindow: model.contextWindow,
      maxOutputTokens: model.params.max_output_tokens,
      config: model.compaction,
    });

    expect(budget.triggerAt).toBe(900_000);
  });

  test('rounds ratio-derived budgets down to whole tokens', () => {
    const budget = getCompactionBudget({
      contextWindow: 1_001,
      maxOutputTokens: 101,
      config: {
        ...config,
        safetyMarginTokens: 0,
      },
    });

    expect(budget).toMatchObject({
      inputLimit: 50,
      triggerAt: 900,
      keepRecentMin: 30,
      keepRecentTarget: 50,
    });
    expect([
      budget.inputLimit,
      budget.triggerAt,
      budget.keepRecentMin,
      budget.keepRecentTarget,
    ].every(Number.isInteger)).toBe(true);
  });
});

describe('allocateCompactionBudget', () => {
  test('uses the configured summary limit when recent context has room', () => {
    expect(allocateCompactionBudget({
      triggerAt: 1_000,
      fixedTokens: 100,
      keepRecentMin: 200,
      summaryMaxTokens: 300,
    })).toEqual({
      summaryLimit: 300,
      keepLimit: 600,
    });
  });

  test('shrinks the summary limit to preserve recent context', () => {
    expect(allocateCompactionBudget({
      triggerAt: 1_000,
      fixedTokens: 100,
      keepRecentMin: 200,
      summaryMaxTokens: 800,
    })).toEqual({
      summaryLimit: 700,
      keepLimit: 200,
    });
  });

  test('rejects compaction when no recent context remains', () => {
    expect(() => allocateCompactionBudget({
      triggerAt: 1_000,
      fixedTokens: 950,
      keepRecentMin: 100,
      summaryMaxTokens: 300,
    })).toThrow('No budget for a summary');
  });
});
