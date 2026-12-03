import { planCompaction } from './plan.ts';
import { summarize } from './summary.ts';
import { estimateInput } from '@/context/usage/estimates.ts';
import { summaryMessages } from '@/context/messages.ts';
import { allocateCompactionBudget } from './budget.ts';
import type {
  ResponseCreateParams,
  ResponseInputItem,
} from '@/model/api/responses/types.ts';
import type {
  AgentModel,
  ModelIdentity,
} from '@/model/types.ts';
import type { History } from '@/run/history.ts';
import type { CompactionBudget } from './budget.ts';
import type { CompactionResult } from './types.ts';

export async function compact({
  history,
  model,
  budget,
  params,
  extraInput = [],
  signal,
}: {
  history: History;
  model: AgentModel;
  budget: CompactionBudget;
  params: ResponseCreateParams;
  extraInput?: readonly ResponseInputItem[];
  signal: AbortSignal;
}): Promise<CompactionResult> {
  try {
    const turnStart = history.turnStart;
    if (turnStart === undefined) {
      throw new Error('No active turn to preserve');
    }
    const target = identity(model);
    const raw = history.getHistory();
    const currentStart = history.contextStart;
    const fixedTokens = estimateInput({
      ...params,
      input: [...summaryMessages(''), ...extraInput],
    });
    const allocation = allocateCompactionBudget({
      triggerAt: budget.triggerAt,
      fixedTokens,
      keepRecentMin: budget.keepRecentMin,
      summaryMaxTokens: budget.summaryMaxTokens,
    });
    const plan = planCompaction({
      history: raw,
      userStarts: history.getUserStarts(),
      contextStart: currentStart,
      turnStart,
      target,
      keepMin: budget.keepRecentMin,
      keepTarget: budget.keepRecentTarget,
      keepLimit: allocation.keepLimit,
      previousSummary: history.summary,
    });
    const generated = plan.isSplitTurn
      ? await summarizeSplitTurn({
        history,
        model,
        plan,
        maxSummaryTokens: allocation.summaryLimit,
        safetyMarginTokens: budget.safetyMarginTokens,
        signal,
      })
      : await summarize({
        client: model.client,
        model,
        prefix: plan.prefix,
        previousSummary: history.summary,
        maxSummaryTokens: allocation.summaryLimit,
        safetyMarginTokens: budget.safetyMarginTokens,
        signal,
      });
    const summary = plan.isSplitTurn
      ? generated
      : preserveActiveRequest(
        generated,
        plan.turnStart,
        plan.contextStart,
        history.turnRequest,
      );
    signal.throwIfAborted();

    const input = [
      ...history.projectInput(target, plan.keepFrom, undefined, {
        summary,
      }),
      ...structuredClone(extraInput),
    ];
    const after = estimateInput({
      ...params,
      input,
    });
    const before = estimateInput(params);
    if (after >= budget.triggerAt || after >= before) {
      throw new Error(
        'Compacted input must shrink and fit the budget',
      );
    }
    signal.throwIfAborted();
    history.commitSummary({
      historyLength: plan.historyLength,
      contextStart: plan.contextStart,
      turnStart: plan.turnStart,
      previousSummary: plan.previousSummary,
      keepFrom: plan.keepFrom,
      summary,
    });
    return { status: 'completed' };
  } catch (error) {
    return {
      status: signal.aborted ? 'cancelled' : 'error',
      error,
    };
  }
}

function identity(model: AgentModel): ModelIdentity {
  return {
    providerId: model.providerId,
    api: model.api,
    modelId: model.id,
  };
}

async function summarizeSplitTurn({
  history,
  model,
  plan,
  maxSummaryTokens,
  safetyMarginTokens,
  signal,
}: {
  history: History;
  model: AgentModel;
  plan: ReturnType<typeof planCompaction>;
  maxSummaryTokens: number;
  safetyMarginTokens: number;
  signal: AbortSignal;
}): Promise<string> {
  const historyLimit = plan.prefix.length > 0
    ? Math.max(1, Math.floor(maxSummaryTokens / 2))
    : 0;
  const turnLimit = historyLimit > 0
    ? Math.max(1, maxSummaryTokens - historyLimit)
    : maxSummaryTokens;
  const historySummary = plan.prefix.length > 0
    ? await summarize({
      client: model.client,
      model,
      prefix: plan.prefix,
      previousSummary: history.summary,
      maxSummaryTokens: historyLimit,
      safetyMarginTokens,
      signal,
    })
    : history.summary.trim();
  const turnSummary = await summarize({
    client: model.client,
    model,
    prefix: plan.turnPrefix,
    previousSummary: '',
    maxSummaryTokens: turnLimit,
    safetyMarginTokens,
    kind: 'turn',
    signal,
  });
  return mergeSplitSummary(
    historySummary,
    history.turnRequest,
    turnSummary,
  );
}

function mergeSplitSummary(
  history: string,
  request: string,
  turn: string,
): string {
  const sections: string[] = [];
  if (history.trim()) {
    sections.push(history.trim());
  }
  const requestSection = request.trim()
    ? `## Current Request\n\n${request.trim()}`
    : '';
  if (requestSection && !history.includes(requestSection)) {
    sections.push(requestSection);
  }
  if (turn.trim()) {
    sections.push(`## Current Turn Progress\n\n${turn.trim()}`);
  }
  return sections.join('\n\n');
}

function preserveActiveRequest(
  summary: string,
  turnStart: number,
  contextStart: number,
  request: string,
): string {
  if (turnStart >= contextStart || !request.trim()) {
    return summary;
  }
  return mergeSplitSummary(summary, request, '');
}
