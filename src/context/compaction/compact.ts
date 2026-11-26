import type {
  ResponsesClient,
  ResponseCreateParams,
  ResponseInputItem,
} from '../../model/api/responses/types.ts';
import type { Context } from '../context.ts';
import { summaryMessages } from '../history.ts';
import {
  estimateContent,
  estimateInput,
} from '../usage/estimates.ts';
import type { CompactionBudget, CompactionResult } from '../types.ts';
import {
  getSummaryLimit,
  SUMMARY_ESCAPE_FACTOR,
} from './budget.ts';
import { summarize } from './summary.ts';

export async function compact({
  budget,
  context,
  modelId,
  client,
  contextWindow,
  signal,
  requestConfig,
  buildRequest,
}: {
  budget: CompactionBudget,
  context: Context,
  modelId: string;
  client: ResponsesClient,
  contextWindow: number;
  signal: AbortSignal,
  requestConfig?: Pick<
    ResponseCreateParams,
    'instructions' | 'include' | 'reasoning'
  > | undefined;
  buildRequest: (input: ResponseInputItem[]) => ResponseCreateParams;
}): Promise<CompactionResult> {
  try {
    const required = estimateInput(buildRequest([
      ...summaryMessages(''),
      ...context.requiredInput(),
    ]));
    const summaryLimit = getSummaryLimit(
      budget.threshold - required,
      budget.maxSummaryTokens,
    );
    if (summaryLimit <= 0) {
      throw new Error('No budget for a summary');
    }
    const summaryWrapper = estimateInput(
      buildRequest(summaryMessages(''))
    );
    const reservedTokens = summaryWrapper
      + summaryLimit * SUMMARY_ESCAPE_FACTOR;
    const plan = context.plan({
      keepRecentTokens: budget.keepRecentTokens,
      keepLimit: budget.threshold - reservedTokens,
    });
    const summary = await summarize({
      prefix: plan.prefix,
      client,
      modelId,
      contextWindow,
      maxSummaryTokens: summaryLimit,
      summary: plan.summary,
      margin: budget.margin,
      signal,
      requestConfig,
    });
    signal.throwIfAborted();
    if (
      estimateContent(summary) > summaryLimit
      || estimateInput(
        buildRequest(summaryMessages(summary))
      ) > reservedTokens
    ) {
      throw new Error('Summary exceeds available budget');
    }
    const input = context.preview(plan, summary);
    const after = estimateInput(buildRequest(input));
    const before = estimateInput(
      buildRequest(context.toInput())
    );
    if (
      after > budget.threshold
      || after >= before
    ) {
      throw new Error(
        'Compacted input must shrink and fit the budget'
      );
    }
    signal.throwIfAborted();
    context.commit(plan, summary);
    return { status: 'completed' };
  } catch (error) {
    return failure(error, signal);
  }
}

function failure(error: unknown, signal: AbortSignal): CompactionResult {
  return {
    status: signal.aborted ? 'cancelled' : 'error',
    error,
  };
}
