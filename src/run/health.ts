import { createHash } from 'node:crypto';
import { isObject } from '../utils/guards.ts';
import type { FunctionCall } from '../model/api/responses/types.ts';

/**
 * 连续无进展后要求模型停止调用工具并总结当前任务状态
 */
export const STALLED_INSTRUCTIONS = `
Repeated tool calls have produced no new successful information.
Do not call any more tools. Using only the available context, provide a concise, user-facing response that covers:
- confirmed findings and completed work
- unfinished or unverified work
- concrete blockers or the next useful step, if known

If the task could not be completed, say so directly.
Do not invent missing results or present unfinished work as completed.
`.trim();

/**
 * 跟踪工具调用的进展并检测连续无进展
 */
export class Health {
  #recent = new Set<string>();

  #progress = false;
  #state = 0;
  /**
   * 记录工具调用及其结果并更新本回合进展
   */
  record(call: FunctionCall, output: string): void {
    let args = call.arguments;
    try {
      const value: unknown = JSON.parse(args);
      args = JSON.stringify(sortKeys(value));
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error;
      }
    }
    const key = createHash('sha256')
      .update(JSON.stringify([call.name, args, output]))
      .digest('hex');

    if (!this.#recent.has(key)) {
      this.#progress = true;
    }
    this.#recent.delete(key);
    this.#recent.add(key);
    if (this.#recent.size > 32) {
      const oldest = this.#recent.values().next().value;
      if (oldest !== undefined) {
        this.#recent.delete(oldest);
      }
    }
  }

  /**
   * 结束当前回合并在连续无进展时返回停转状态
   */
  endTurn(): boolean {
    this.#state = this.#progress ? 0 : this.#state + 1;
    this.#progress = false;
    return this.#state >= 3;
  }
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (isObject(value)) {
    return Object.fromEntries(Object.keys(value)
      .sort()
      .map(key => [key, sortKeys(value[key])]));
  }
  return value;
}
