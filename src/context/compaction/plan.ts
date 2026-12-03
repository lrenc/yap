import { projectHistory } from '@/context/history.ts';
import { estimateEntries } from '@/context/usage/estimates.ts';
import type { ModelIdentity } from '@/model/types.ts';
import type { HistoryEntry } from '@/run/types.ts';
import type { CompactionPlan } from './types.ts';

interface Candidate {
  start: number;
  tokens: number;
  kind: 'user' | 'tool';
}

export function planCompaction({
  history,
  userStarts,
  contextStart,
  turnStart,
  target,
  keepMin,
  keepTarget,
  keepLimit,
  previousSummary = '',
}: {
  history: readonly HistoryEntry[];
  userStarts: readonly number[];
  contextStart: number;
  turnStart: number;
  target: ModelIdentity;
  keepMin: number;
  keepTarget: number;
  keepLimit: number;
  previousSummary?: string;
}): CompactionPlan {
  if (
    turnStart < 0
    || turnStart >= history.length
    || contextStart < 0
    || contextStart >= history.length
  ) {
    throw new Error('Invalid history range');
  }
  if (keepLimit <= 0) {
    throw new Error('No budget for retained context');
  }

  const selected = findBoundary({
    history,
    userStarts: new Set(userStarts),
    contextStart,
    target,
    keepMin,
    keepTarget,
    keepLimit,
  });
  if (!selected) {
    throw new Error('No safe compaction boundary');
  }

  const isSplitTurn = selected.start > turnStart
    && turnStart >= contextStart;
  const historyEnd = isSplitTurn ? turnStart : selected.start;
  const prefix = projectHistory(
    history.slice(contextStart, historyEnd),
    target,
    { includeReasoning: false },
  );
  const turnPrefix = isSplitTurn
    ? projectHistory(
      history.slice(turnStart, selected.start),
      target,
      { includeReasoning: false },
    )
    : [];
  if (prefix.length === 0 && turnPrefix.length === 0) {
    throw new Error('No content to summarize');
  }
  return {
    historyLength: history.length,
    contextStart,
    turnStart,
    previousSummary,
    keepFrom: selected.start,
    prefix,
    turnPrefix,
    isSplitTurn,
  };
}

function findBoundary({
  history,
  userStarts,
  contextStart,
  target,
  keepMin,
  keepTarget,
  keepLimit,
}: {
  history: readonly HistoryEntry[];
  userStarts: ReadonlySet<number>;
  contextStart: number;
  target: ModelIdentity;
  keepMin: number;
  keepTarget: number;
  keepLimit: number;
}): Candidate | undefined {
  let tokens = 0;
  let selected: Candidate | undefined;
  let above: Candidate | undefined;
  let below: Candidate | undefined;
  const outputs = new Set<string>();

  for (let start = history.length - 1; start > contextStart; start--) {
    const entry = history[start];
    if (!entry) {
      continue;
    }
    tokens += estimateEntries([entry], target);
    if (tokens > keepLimit) {
      break;
    }
    const candidate = boundaryAt(entry, start, userStarts, outputs);
    if (tokens > keepTarget) {
      if (selected) {
        break;
      }
      if (candidate) {
        above = { ...candidate, tokens };
        break;
      }
    } else if (tokens >= keepMin) {
      if (
        candidate
        && (
          selected === undefined
          || candidate.kind === 'user'
          || selected.kind === 'tool'
        )
      ) {
        selected = { ...candidate, tokens };
      }
    } else if (candidate) {
      below = { ...candidate, tokens };
    }

    if (entry.type === 'tool') {
      outputs.add(entry.call.call_id);
    } else if (entry.type === 'user') {
      outputs.clear();
    }
  }

  return selected ?? above ?? below;
}

function boundaryAt(
  entry: HistoryEntry,
  start: number,
  userStarts: ReadonlySet<number>,
  outputs: ReadonlySet<string>,
): Pick<Candidate, 'start' | 'kind'> | undefined {
  if (entry.type === 'user' && userStarts.has(start)) {
    return { start, kind: 'user' };
  }
  if (entry.type !== 'response') {
    return;
  }
  const calls = entry.output.filter(item => item.type === 'function_call');
  if (
    calls.length > 0
    && calls.every(call => outputs.has(call.call_id))
  ) {
    return { start, kind: 'tool' };
  }
}
