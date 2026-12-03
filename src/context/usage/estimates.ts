import { Buffer } from 'node:buffer';
import {
  isObject,
  isPositiveInteger,
} from '../../utils/guards.ts';
import {
  projectHistory,
  sameIdentity,
} from '../history.ts';
import type {
  FunctionTool,
  ResponseCreateParams,
  ResponseInputItem,
} from '../../model/api/responses/types.ts';
import type { ModelIdentity } from '../../model/types.ts';
import type {
  HistoryEntry,
  RequestInfo,
} from '../../run/types.ts';

const ITEM_OVERHEAD = 4;

/**
 * 估算字符串的 token 数。
 */
export function estimateText(text: string): number {
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 3);
}

export function estimateContent(text: string): number {
  return estimateText(text);
}

export function estimateItems(
  items: readonly (ResponseInputItem | FunctionTool)[],
): number {
  let tokens = 0;
  for (const item of items) {
    tokens += estimateItem(item);
  }
  return tokens;
}

export function estimateEntries(
  entries: readonly HistoryEntry[],
  target: ModelIdentity,
  options: {
    includeReasoning?: boolean;
  } = {},
): number {
  return estimateItems(projectHistory(entries, target, {
    ...options,
    clone: false,
  }));
}

export function estimateInput(request: Pick<
  ResponseCreateParams,
  'instructions' | 'tools' | 'input'
>): number {
  const { instructions, tools, input } = request;
  let tokens = 0;
  if (instructions) {
    tokens += estimateText(instructions) + ITEM_OVERHEAD;
  }
  const items: ResponseInputItem[] = typeof input === 'string'
    ? [{ role: 'user', content: input }]
    : input;
  tokens += estimateItems(items);
  tokens += estimateItems(tools ?? []);
  return tokens;
}

export function estimateContext({
  params,
  history,
  contextStart,
  request,
  target,
}: {
  params: ResponseCreateParams;
  history: readonly HistoryEntry[];
  contextStart: number;
  request: RequestInfo;
  target: ModelIdentity;
}): number {
  const tokens = calibrateTokens({
    history,
    contextStart,
    request,
    target,
  });
  return tokens ?? estimateInput(params);
}

function calibrateTokens({
  history,
  contextStart,
  request,
  target,
}: {
  history: readonly HistoryEntry[];
  contextStart: number;
  request: RequestInfo;
  target: ModelIdentity;
}): number | undefined {
  if (
    !request.endpoint?.trim()
    || request.hasExtraInput !== false
    || request.contextStart !== contextStart
  ) {
    return;
  }

  for (let i = history.length - 1; i >= contextStart; i--) {
    const entry = history[i];
    if (
      entry?.type !== 'response'
      || !sameIdentity(entry.source, target)
      || !isCompatible(entry.request ?? null, request)
    ) {
      continue;
    }
    let tokens = usageTokens(entry.usage);
    if (tokens === undefined) {
      continue;
    }
    tokens += estimateEntries(history.slice(i + 1), target);
    return tokens;
  }
}

function isCompatible(
  previous: RequestInfo | null,
  request: RequestInfo,
): boolean {
  const { model, endpoint, signature, contextStart } = request;
  return previous?.hasExtraInput === false
    && previous.model === model
    && previous.signature === signature
    && previous.endpoint === endpoint
    && previous.contextStart === contextStart;
}

export function usageTokens(usage: unknown): number | undefined {
  if (!isObject(usage)) {
    return;
  }
  const {
    total_tokens: total,
    input_tokens: input,
    output_tokens: output,
  } = usage;
  if (isPositiveInteger(total)) {
    return total;
  }
  if (total !== undefined && total !== null && total !== 0) {
    return;
  }
  if (
    (input !== 0 && !isPositiveInteger(input))
    || (output !== 0 && !isPositiveInteger(output))
  ) {
    return;
  }
  const tokens = input + output;
  return tokens > 0 ? tokens : undefined;
}

function estimateItem(item: ResponseInputItem | FunctionTool): number {
  return estimateText(JSON.stringify(item)) + ITEM_OVERHEAD;
}
