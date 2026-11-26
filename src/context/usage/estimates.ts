import { Buffer } from 'node:buffer';
import { isObject, isPositiveInteger } from '../../utils/guards.ts';
import type { ResponseInputItem } from '../../model/provider/openai/types.ts';
import type { HistoryEntry, RequestInfo } from '../types.ts';
import type {
  CalibrationInput,
  ContextEstimateInput,
  TokenUsageItem,
  TokenUsageRequest,
} from './types.ts';

const ITEM_OVERHEAD = 4;

/**
 * 估算字符串的 token 数。
 */
export function estimateContent(text: string): number {
  return estimateText(text);
}

/**
 * 估算一组历史记录的 token 数。
 */
export function estimateEntries(
  entries: readonly HistoryEntry[],
): number {
  let tokens = 0;
  for (const entry of entries) {
    tokens += estimateEntry(entry);
  }
  return tokens;
}

/**
 * 估算一次模型输入负载的 token 数。
 */
export function estimateInput(request: TokenUsageRequest): number {
  const { instructions, tools, input } = request;
  let tokens = 0;

  if (instructions) {
    tokens += estimateText(instructions) + ITEM_OVERHEAD;
  }
  const items: ResponseInputItem[] = typeof input === 'string'
    ? [{ role: 'user', content: input }]
    : input;

  for (const item of items) {
    tokens += estimateItem(item);
  }
  for (const tool of tools ?? []) {
    tokens += estimateItem(tool);
  }
  return tokens;
}

/**
 * 优先使用真实用量校准，否则按输入负载估算。
 */
export function estimateContext({
  params,
  history,
  contextStart,
  request,
}: ContextEstimateInput): number {
  const tokens = calibrateTokens({
    history,
    contextStart,
    request,
  });
  if (tokens !== undefined) {
    return tokens;
  }
  return estimateInput(params);
}

/**
 * 用历史响应中的真实 token 用量构造基准值。
 */
function calibrateTokens({
  history,
  contextStart,
  request,
}: CalibrationInput): number | undefined {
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
      || !isCompatible(entry.request ?? null, request)
    ) {
      continue;
    }
    let tokens = getUsageTokens(entry.usage);
    if (tokens === undefined) {
      continue;
    }
    for (let tail = i + 1; tail < history.length; tail++) {
      const next = history[tail];
      if (next === undefined) {
        throw new Error('Missing history entry');
      }
      tokens += estimateEntry(next);
    }
    return tokens;
  }
}

/**
 * 判断历史请求是否与当前请求兼容。
 */
function isCompatible(
  prev: RequestInfo | null,
  request: RequestInfo,
): boolean {
  const { model, endpoint, signature, contextStart } = request;
  return (
    prev?.hasExtraInput === false
    && prev.model === model
    && prev.signature === signature
    && prev.endpoint === endpoint
    && prev.contextStart === contextStart
  );
}

/**
 * 获取历史响应中的真实 token 用量。
 */
function getUsageTokens(usage: unknown): number | undefined {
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
  if (
    total !== undefined
    && total !== null
    && total !== 0
  ) {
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

function estimateEntry(entry: HistoryEntry): number {
  if (entry.type === 'user') {
    return estimateItem(entry.message);
  }
  if (entry.type === 'toolResult') {
    return estimateItem(entry.result);
  }
  let tokens = 0;
  for (const item of entry.output) {
    tokens += estimateItem(item);
  }
  return tokens;
}

function estimateItem(item: TokenUsageItem): number {
  return estimateText(JSON.stringify(item)) + ITEM_OVERHEAD;
}

function estimateText(text: string): number {
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 3);
}
