import {
  Health,
  STALLED_INSTRUCTIONS,
} from './health.ts';
import {
  buildRequest,
  captureRequest,
  captureRunConfig,
} from './request.ts';
import { compact } from '@/context/compaction/compact.ts';
import {
  getCompactionBudget,
  type CompactionBudget,
} from '@/context/compaction/budget.ts';
import {
  estimateText,
  usageTokens,
} from '@/context/usage/estimates.ts';
import { functionCalls, responseText } from './response.ts';
import { RunStream } from './stream.ts';
import { executeTool } from './toolCall.ts';
import { captureToolSummary } from './toolSummary.ts';
import { History } from './history.ts';
import type {
  FunctionCall,
  ResponseCreateParams,
  ResponseInputItem,
  ResponsesClient,
  ResponsesResponse,
} from '@/model/api/responses/types.ts';
import type { ModelIdentity } from '@/model/types.ts';
import type { Tool } from '@/tools/types.ts';
import type {
  RunConfigResolver,
  RunConfigSnapshot,
} from './types.ts';
import type {
  AgentEvent,
  AgentResult,
  AgentTextPart,
  RequestInfo,
  RunOptions,
  ToolOutcome,
} from './types.ts';

interface ExecutionOptions extends RunOptions {
  streaming: boolean;
  resolveRunConfig: RunConfigResolver;
}

export class Run {
  signal: AbortSignal;
  result: Promise<AgentResult>;
  stream: RunStream;

  #history: History;
  #resolveRunConfig: RunConfigResolver;
  #streaming: boolean;
  #controller = new AbortController();
  #health = new Health();
  #ownsTurn = false;

  #execution: Promise<AgentResult> | null = null;
  #requestController: AbortController | null = null;
  #interrupted = false;
  #inputPending = false;
  #turns = 0;
  #stalled = false;
  #finished = false;
  #tools: readonly Tool[] = [];
  #resolve!: (result: AgentResult) => void;

  constructor(
    history: History,
    options: ExecutionOptions,
  ) {
    this.#history = history;
    this.#resolveRunConfig = options.resolveRunConfig;
    this.#streaming = options.streaming;
    this.signal = options.signal
      ? AbortSignal.any([this.#controller.signal, options.signal])
      : this.#controller.signal;
    this.stream = new RunStream(() => this.cancel());
    this.result = new Promise(resolve => {
      this.#resolve = resolve;
    });
  }

  get hasPendingInput(): boolean {
    return this.#inputPending && (this.#finished || !this.signal.aborted);
  }

  execute(messages: string[] = []): Promise<AgentResult> {
    if (this.#execution) {
      return this.#execution;
    }
    if (this.#finished) {
      return this.result;
    }
    this.#inputPending = messages.length > 0;
    this.#execution = this.#run([...messages]);
    return this.#execution;
  }

  async #run(messages: string[]): Promise<AgentResult> {
    const result = await this.#executeLoop(messages);
    this.finish(result);
    return result;
  }

  async #executeLoop(messages: string[]): Promise<AgentResult> {
    let stopReason: AgentResult['stopReason'] = 'completed';
    let response: ResponsesResponse | null = null;
    let error: unknown;
    let stopped = this.#stoppedResult(response, error);
    if (stopped) {
      return stopped;
    }
    try {
      const config = await this.#captureConfig();
      stopped = this.#stoppedResult(response, error);
      if (stopped) {
        return stopped;
      }
      this.#tools = config.tools;
      const { model } = config;
      const client = model.client;
      const source = identity(model);
      const budget = getCompactionBudget({
        contextWindow: model.contextWindow,
        maxOutputTokens: model.params.max_output_tokens,
        config: model.compaction,
      });
      assertInputLimit(messages, budget);
      for (const content of messages) {
        this.#history.addUserMessage(content);
      }
      this.#ownsTurn = messages.length > 0;
      this.#inputPending = false;
      while (true) {
        if (this.signal.aborted) {
          stopReason = 'cancelled';
          break;
        }
        if (this.#interrupted) {
          stopReason = 'interrupted';
          break;
        }
        const captured = captureRequest(
          this.#buildRequest(config),
          {
            endpoint: client.endpoint,
            contextStart: this.#history.contextStart,
            hasExtraInput: this.#stalled,
          },
        );
        const { params } = captured;
        const contextTokens = this.#history.estimate(
          params,
          captured.request,
          source,
        );
        if (contextTokens >= budget.triggerAt) {
          this.#emitContextUsage(contextTokens);
          await this.#compact(model, budget, params);
          continue;
        }
        this.#turns += 1;
        const effort = params.reasoning?.effort;
        const turnStart: Extract<AgentEvent, { type: 'turnStart' }> = {
          type: 'turnStart',
          turn: this.#turns,
          modelId: model.id,
          startedAt: performance.now(),
        };
        if (effort !== undefined) {
          turnStart.reasoningEffort = effort;
        }
        this.#emit(turnStart);
        let next: ResponsesResponse | null;
        try {
          next = await this.#requestModel(client, params);
        } catch (error) {
          this.#emitContextUsage(contextTokens);
          throw error;
        }
        if (!next || this.signal.aborted || this.#interrupted) {
          this.#emitContextUsage(contextTokens);
          continue;
        }
        response = next;
        const calls = this.#acceptResponse(
          response,
          model,
          captured.request,
        );
        if (calls.length > 0) {
          await this.#runTools(calls);
        }
        this.#emitContextUsage(this.#contextTokensAfterResponse({
          config,
          client,
          params,
          request: captured.request,
          source,
          response,
        }));
        if (calls.length === 0) {
          if (this.#stalled) {
            stopReason = 'stalled';
          }
          break;
        }
        if (this.signal.aborted || this.#interrupted) {
          continue;
        }
        if (this.#stalled) {
          stopReason = 'stalled';
          break;
        }
        this.#stalled = this.#health.endTurn();
      }
    } catch (cause) {
      error = cause;
      if (this.signal.aborted) {
        stopReason = 'cancelled';
      } else if (this.#interrupted) {
        stopReason = 'interrupted';
      } else {
        stopReason = 'error';
      }
    }
    return {
      stopReason,
      response,
      turns: this.#turns,
      error,
    };
  }

  #stoppedResult(
    response: ResponsesResponse | null,
    error: unknown,
  ): AgentResult | null {
    if (!this.signal.aborted && !this.#interrupted) {
      return null;
    }
    return {
      stopReason: this.signal.aborted ? 'cancelled' : 'interrupted',
      response,
      turns: 0,
      error,
    };
  }

  async #captureConfig(): Promise<RunConfigSnapshot> {
    return this.#withRequest(async signal => {
      signal.throwIfAborted();
      const captured = Promise.resolve(
        this.#resolveRunConfig(signal),
      ).then(config => {
        signal.throwIfAborted();
        return captureRunConfig(config);
      });
      let onAbort!: () => void;
      const aborted = new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) {
          onAbort();
        }
      });
      try {
        const config = await Promise.race([captured, aborted]);
        signal.throwIfAborted();
        return config;
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
    });
  }

  async #requestModel(
    client: ResponsesClient,
    params: ResponseCreateParams,
  ): Promise<ResponsesResponse | null> {
    return this.#withRequest(async signal => {
      try {
        signal.throwIfAborted();
        const response = this.#streaming
          ? await this.#readStream(client, params, signal)
          : await client.create(params, { signal });
        signal.throwIfAborted();
        if (!response) {
          throw new Error('Missing final model response');
        }
        return response;
      } catch (error) {
        if (!signal.aborted) {
          throw error;
        }
        return null;
      }
    });
  }

  #contextTokensAfterResponse({
    config,
    client,
    params,
    request,
    source,
    response,
  }: {
    config: RunConfigSnapshot;
    client: ResponsesClient;
    params: ResponseCreateParams;
    request: RequestInfo;
    source: ModelIdentity;
    response: ResponsesResponse;
  }): number {
    if (
      usageTokens(response.usage) !== undefined
      && request.hasExtraInput === false
    ) {
      return this.#history.estimate(params, request, source);
    }
    const captured = captureRequest(
      this.#buildRequest(config),
      {
        endpoint: client.endpoint,
        contextStart: this.#history.contextStart,
        hasExtraInput: this.#stalled,
      },
    );
    return this.#history.estimate(
      captured.params,
      captured.request,
      source,
    );
  }

  async #readStream(
    client: ResponsesClient,
    params: ResponseCreateParams,
    signal: AbortSignal,
  ): Promise<ResponsesResponse | null> {
    const stream = await client.stream(params, { signal });
    let response: ResponsesResponse | null = null;
    for await (const event of stream) {
      if (signal.aborted) {
        break;
      }
      if (event.type === 'response.output_text.delta') {
        this.#emit({
          type: 'textDelta',
          turn: this.#turns,
          delta: event.delta,
        });
      } else if (event.type === 'response.refusal.delta') {
        this.#emit({
          type: 'refusalDelta',
          turn: this.#turns,
          delta: event.delta,
        });
      }
      if ('response' in event) {
        response = event.response;
      }
    }
    return response;
  }

  #buildRequest(config: RunConfigSnapshot): ResponseCreateParams {
    const params = buildRequest(
      config,
      this.#prepareInput(this.#history.toInput(identity(config.model))),
    );
    if (this.#stalled) {
      params.tool_choice = 'none';
    }
    return params;
  }

  #prepareInput(input: ResponseInputItem[]): ResponseInputItem[] {
    if (this.#stalled) {
      input.push({
        role: 'developer',
        content: STALLED_INSTRUCTIONS,
      });
    }
    return input;
  }

  #acceptResponse(
    response: ResponsesResponse,
    model: RunConfigSnapshot['model'],
    request: RequestInfo,
  ): FunctionCall[] {
    this.#history.addResponse(response, {
      providerId: model.providerId,
      api: model.api,
      modelId: model.id,
    }, request);
    this.#emitTextDone(response.output);
    return functionCalls(response.output);
  }

  #emitTextDone(output: ResponsesResponse['output']): void {
    if (!this.#streaming) {
      return;
    }
    const parts: AgentTextPart[] = [];
    for (const item of output) {
      if (item.type !== 'message') {
        continue;
      }
      for (const part of item.content) {
        if (part.type === 'refusal') {
          parts.push({ type: 'refusal', refusal: part.refusal });
        } else {
          parts.push({ type: 'outputText', text: part.text });
        }
      }
    }
    this.#emit({
      type: 'textDone',
      turn: this.#turns,
      text: responseText(output),
      parts,
    });
  }

  async #runTools(calls: FunctionCall[]): Promise<void> {
    for (const call of calls) {
      const tool = this.#tools.find(item => item.name === call.name);
      let result: ToolOutcome;
      let durationMs: number | undefined;
      if (this.#stalled) {
        result = {
          status: 'skipped',
          output: JSON.stringify({
            error: 'Not executed: run stalled.',
          }),
        };
      } else if (this.signal.aborted || this.#interrupted) {
        result = {
          status: 'skipped',
          output: JSON.stringify({
            error: 'Not executed: run cancelled or interrupted.',
          }),
        };
      } else {
        const startedAt = performance.now();
        this.#emit({
          type: 'toolStart',
          call: structuredClone(call),
          startedAt,
          info: captureToolSummary({ tool, call }),
        });
        result = await executeTool({
          tools: this.#tools,
          call,
          signal: this.signal,
          onDurationStart: () => {
            this.#emit({
              type: 'toolDurationStart',
              call: structuredClone(call),
              startedAt: performance.now(),
            });
          },
          onDurationEnd: durationMs => {
            this.#emit({
              type: 'toolDurationEnd',
              call: structuredClone(call),
              durationMs,
            });
          },
        });
        durationMs = Math.max(
          0,
          Math.round(performance.now() - startedAt),
        );
      }
      this.#history.addTool(call, result.output);
      this.#emit({
        type: 'toolEnd',
        call: structuredClone(call),
        ...(durationMs === undefined ? {} : { durationMs }),
        info: captureToolSummary({
          tool,
          call,
          details: result.details,
          output: result.output,
        }),
        ...result,
      });
      if (result.status === 'completed') {
        this.#health.record(call, result.output);
      }
    }
  }

  interrupt(): void {
    this.#interrupted = true;
    this.#requestController?.abort();
  }

  cancel(): void {
    this.#controller.abort();
  }

  finish(result: AgentResult): void {
    if (this.#finished) {
      return;
    }
    this.#finished = true;
    if (result.stopReason !== 'interrupted' || this.signal.aborted) {
      this.#inputPending = false;
    }
    if (this.#ownsTurn) {
      this.#history.endTurn();
    }
    this.#emit({ type: 'done', result });
    this.stream.close();
    this.#resolve(result);
  }

  #emit(event: AgentEvent): void {
    if (this.#streaming) {
      this.stream.emit(event);
    }
  }

  #emitContextUsage(tokens: number): void {
    this.#emit({
      type: 'contextUsage',
      tokens,
    });
  }

  async #withRequest<T>(
    operation: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const controller = new AbortController();
    this.#requestController = controller;
    const signal = AbortSignal.any([this.signal, controller.signal]);
    try {
      return await operation(signal);
    } finally {
      if (this.#requestController === controller) {
        this.#requestController = null;
      }
    }
  }

  async #compact(
    model: RunConfigSnapshot['model'],
    budget: CompactionBudget,
    params: ResponseCreateParams,
  ): Promise<void> {
    this.#emit({
      type: 'compactionStart',
      startedAt: performance.now(),
    });
    const result = await this.#withRequest(signal => compact({
      history: this.#history,
      model,
      budget,
      params,
      extraInput: this.#stalled
        ? [{
          role: 'developer',
          content: STALLED_INSTRUCTIONS,
        }]
        : [],
      signal,
    }));
    this.#emit({
      type: 'compactionEnd',
      status: result.status,
    });
    if (result.status !== 'completed') {
      throw result.error;
    }
  }
}

function identity(model: RunConfigSnapshot['model']): ModelIdentity {
  return {
    providerId: model.providerId,
    api: model.api,
    modelId: model.id,
  };
}

function assertInputLimit(
  messages: readonly string[],
  budget: CompactionBudget,
): void {
  let tokens = 0;
  for (const message of messages) {
    tokens += estimateText(message) + 4;
  }
  if (tokens > budget.inputLimit) {
    throw new Error(
      `User input exceeds the context limit `
      + `(${tokens} > ${budget.inputLimit} tokens)`,
    );
  }
}
