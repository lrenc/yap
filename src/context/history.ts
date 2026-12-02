import type {
  FunctionCallOutput,
  ResponseInputItem,
  ResponseOutputItem,
} from '../model/api/responses/types.ts';
import type { ModelIdentity } from '../model/types.ts';
import type { HistoryEntry } from '../run/types.ts';

export function projectHistory(
  entries: readonly HistoryEntry[],
  target: ModelIdentity,
  options: {
    clone?: boolean;
    includeReasoning?: boolean;
  } = {},
): ResponseInputItem[] {
  const input: ResponseInputItem[] = [];
  for (const entry of entries) {
    if (entry.type === 'user') {
      input.push({
        role: 'user',
        content: entry.content,
      });
      continue;
    }
    if (entry.type === 'tool') {
      const output: FunctionCallOutput = {
        type: 'function_call_output',
        call_id: entry.call.call_id,
        output: entry.output,
      };
      input.push(output);
      continue;
    }
    const sameModel = sameIdentity(entry.source, target);
    for (const item of entry.output) {
      if (
        item.type === 'reasoning'
        && (!sameModel || options.includeReasoning === false)
      ) {
        continue;
      }
      input.push(projectOutputItem(item, sameModel));
    }
  }
  return options.clone === false ? input : structuredClone(input);
}

export function sameIdentity(
  left: ModelIdentity,
  right: ModelIdentity,
): boolean {
  return left.providerId === right.providerId
    && left.api === right.api
    && left.modelId === right.modelId;
}

function projectOutputItem(
  item: ResponseOutputItem,
  sameModel: boolean,
): ResponseOutputItem {
  if (sameModel || item.type !== 'function_call' || item.id === undefined) {
    return item;
  }
  const { id: _id, ...call } = item;
  return call;
}
