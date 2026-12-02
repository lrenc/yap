import type {
  FunctionCall,
  ResponseCreateParams,
  ResponseInputItem,
  ResponsesResponse,
} from '../model/api/responses/types.ts';
import {
  projectHistory,
} from '../context/history.ts';
import { summaryMessages } from '../context/messages.ts';
import {
  estimateContext,
} from '../context/usage/estimates.ts';
import type { ModelIdentity } from '../model/types.ts';
import type {
  HistoryEntry,
  RequestInfo,
} from './types.ts';

/**
 * 保存一次 Session 内的完整模型与工具对话历史
 */
export class History {
  #entries: HistoryEntry[] = [];
  #userStarts: number[] = [];
  #summary = '';
  #contextStart = 0;
  #turnStart: number | undefined;
  #turnRequest = '';

  addUserMessage(content: string): void {
    const start = this.#entries.length;
    if (this.#turnStart === undefined) {
      this.#turnStart = start;
      this.#userStarts.push(start);
      this.#turnRequest = content;
    } else {
      this.#turnRequest += `\n\n${content}`;
    }
    this.#entries.push({ type: 'user', content });
  }

  addResponse(
    response: ResponsesResponse,
    source: ModelIdentity,
    request?: RequestInfo,
  ): void {
    if (response.status !== 'completed') {
      throw new Error(
        response.error?.message ?? `Model response: ${response.status}`,
      );
    }
    const entry: HistoryEntry = {
      type: 'response',
      source,
      output: structuredClone(response.output),
      ...(response.usage === undefined
        ? {}
        : { usage: structuredClone(response.usage) }),
      ...(request === undefined
        ? {}
        : { request: structuredClone(request) }),
    };
    this.#entries.push(entry);
  }

  addTool(call: FunctionCall, output: string): void {
    this.#entries.push({
      type: 'tool',
      call: structuredClone(call),
      output,
    });
  }

  get contextStart(): number {
    return this.#contextStart;
  }

  get summary(): string {
    return this.#summary;
  }

  get turnStart(): number | undefined {
    return this.#turnStart;
  }

  get turnRequest(): string {
    return this.#turnRequest;
  }

  endTurn(): void {
    this.#turnStart = undefined;
    this.#turnRequest = '';
  }

  getHistory(): HistoryEntry[] {
    return structuredClone(this.#entries);
  }

  getUserStarts(): number[] {
    return [...this.#userStarts];
  }

  toInput(target: ModelIdentity): ResponseInputItem[] {
    return this.projectInput(target, this.#contextStart);
  }

  projectInput(
    target: ModelIdentity,
    start: number,
    end = this.#entries.length,
    options: {
      summary?: string | null;
      includeReasoning?: boolean;
    } = {},
  ): ResponseInputItem[] {
    const input = projectHistory(
      this.#entries.slice(start, end),
      target,
      options,
    );
    const summary = options.summary === undefined
      ? this.#summary
      : options.summary;
    if (summary) {
      input.unshift(...summaryMessages(summary));
    }
    return input;
  }

  estimate(
    params: ResponseCreateParams,
    request: RequestInfo,
    target: ModelIdentity,
  ): number {
    return estimateContext({
      params,
      history: this.#entries,
      contextStart: this.#contextStart,
      request,
      target,
    });
  }

  commitSummary({
    historyLength,
    contextStart,
    turnStart,
    previousSummary,
    keepFrom,
    summary,
  }: {
    historyLength: number;
    contextStart: number;
    turnStart: number | undefined;
    previousSummary: string;
    keepFrom: number;
    summary: string;
  }): void {
    if (
      historyLength !== this.#entries.length
      || contextStart !== this.#contextStart
      || turnStart !== this.#turnStart
      || previousSummary !== this.#summary
    ) {
      throw new Error('History changed since compaction was planned');
    }
    const text = summary.trim();
    if (!text || keepFrom <= this.#contextStart) {
      throw new Error('Invalid compaction result');
    }
    this.#summary = text;
    this.#contextStart = keepFrom;
  }
}
