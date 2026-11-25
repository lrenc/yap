import { LoopGuard } from './loop-guard.ts';
import { compact } from '../../context/compaction/compact.ts';
import {
  captureRequest,
  captureRunConfig,
  buildRequest,
  checkPendingInput,
} from './request.ts';
import { functionCalls, responseText } from './response.ts';
import { RunStream } from './stream.ts';
import { executeTool } from './tool-call.ts';
import type {
  OpenAIResponse,
  FunctionCall,
  OpenAIClient,
  ResponseCreateParams,
  ResponseInputItem,
} from '../../model/provider/openai/types.ts';
import type { Context } from '../../context/context.ts';
import type { TokenUsageManager } from '../../context/usage/manager.ts';
import type { CompactionBudget, RequestInfo } from '../../context/types.ts';
import type { AgentModel } from '../../model/types.ts';
import type {
  AgentEvent,
  AgentTextPart,
  RunOptions,
  AgentResult,
  ToolOutcome,
} from './types.ts';
import type { AgentToolset, RunConfigResolver, RunConfigSnapshot } from '../types.ts';
import type { AgentTool } from '../../tools/types.ts';

const STALLED_INSTRUCTIONS = `
Repeated tool calls have produced no new successful information.
Do not call any more tools. Using only the available context, provide a concise, user-facing response that covers:
- confirmed findings and completed work
- unfinished or unverified work
- concrete blockers or the next useful step, if known

If the task could not be completed, say so directly.
Do not invent missing results or present unfinished work as completed.
`.trim();

interface ExecutionOptions extends RunOptions {
  content: string;
  streaming: boolean;
  resolveRunConfig: RunConfigResolver;
}

export class Run {
  readonly content: string;
  readonly signal: AbortSignal;
  readonly result: Promise<AgentResult>;
  readonly stream: RunStream;

  readonly #tools: AgentTool[];
  readonly #context: Context;
  readonly #tokenUsage: TokenUsageManager;
  readonly #resolveRunConfig: RunConfigResolver;
  readonly #streaming: boolean;
  readonly #controller = new AbortController();
  readonly #guard = new LoopGuard();

  #execution: Promise<AgentResult> | null = null;
  #requestController: AbortController | null = null;
  #interrupted = false;
  #inputPending = false;
  #turns = 0;
  #stalled = false;
  #finished = false;
  #resolve!: (result: AgentResult) => void;

  constructor(
    agent: AgentToolset,
    context: Context,
    tokenUsage: TokenUsageManager,
    options: ExecutionOptions,
  ) {
    this.#resolveRunConfig = options.resolveRunConfig;
    this.#tools = agent.tools;
    this.#context = context;
    this.#tokenUsage = tokenUsage;
    this.#streaming = options.streaming;
    this.content = options.content;
    this.signal = options.signal
      ? AbortSignal.any([
        this.#controller.signal,
        options.signal,
      ])
      : this.#controller.signal;
    this.stream = new RunStream(() => this.cancel());
    this.result = new Promise(resolve => {
      this.#resolve = resolve;
    });
  }

  notifyQueue(waitingFor: string | undefined): void {
    this.#emit({ type: 'queue', waitingFor });
  }

  get hasPendingInput() {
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
    let response: OpenAIResponse | null = null;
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
      const { model } = config;
      const client = model.client;
      const budget = checkPendingInput(
        { tools: this.#tools }, this.#tokenUsage, config, [
          ...this.#context.pendingInput(),
          ...messages.map(content => ({
            role: 'user' as const, content
          })),
        ],
      );
      for (const content of messages) {
        this.#context.addUserMessage(content);
      }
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
          this.#buildRequest(config), {
            endpoint: client.endpoint,
            contextStart: this.#context.contextStart,
            hasExtraInput: this.#stalled,
          }
        );
        if (this.#context.estimate(captured) > budget.threshold) {
          await this.#compact(model, budget, captured.params);
          continue;
        }
        this.#turns += 1;
        const effort = captured.params.reasoning?.effort;
        const turnStart: Extract<AgentEvent, { type: 'turnStart' }> = {
          type: 'turnStart',
          turn: this.#turns,
          modelId: captured.params.model,
        };
        if (effort !== undefined) {
          turnStart.reasoningEffort = effort;
        }
        this.#emit(turnStart);
        const next = await this.#requestModel(client, captured.params);
        // 请求返回后仍有一次异步调度，接纳前需再次确认运行状态。
        if (!next || this.signal.aborted || this.#interrupted) {
          continue;
        }
        response = next;
        const calls = this.#acceptResponse(response, captured.request);
        if (calls.length === 0) {
          if (this.#stalled) {
            stopReason = 'stalled';
          }
          break;
        }
        await this.#runTools(calls);
        if (this.signal.aborted || this.#interrupted) {
          continue;
        }
        if (this.#stalled) {
          stopReason = 'stalled';
          break;
        }
        this.#stalled = this.#guard.endTurn();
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
    response: OpenAIResponse | null,
    error: unknown,
  ): AgentResult | null {
    if (!this.signal.aborted && !this.#interrupted) {
      return null;
    }
    return {
      stopReason: this.signal.aborted ? 'cancelled' : 'interrupted',
      response, turns: 0, error,
    };
  }

  async #captureConfig(): Promise<RunConfigSnapshot> {
    return this.#withRequest(async signal => {
      signal.throwIfAborted();
      const resolved = this.#resolveRunConfig(signal);
      const captured = resolved instanceof Promise
        ? resolved.then(config => {
          signal.throwIfAborted();
          return captureRunConfig(config);
        })
        : captureRunConfig(resolved);
      let onAbort!: () => void;
      const aborted = new Promise<never>((_, reject) => {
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

  async #compact(
    model: AgentModel,
    budget: CompactionBudget,
    params: ResponseCreateParams,
  ): Promise<void> {
    this.#emit({ type: 'compactionStart' });
    const result = await this.#withRequest(signal => compact({
      tokenUsage: this.#tokenUsage,
      context: this.#context,
      budget,
      client: model.client,
      modelId: model.id,
      contextWindow: model.contextWindow,
      requestConfig: params,
      signal,
      buildRequest: input => ({
        ...params, input: this.#prepareInput(input),
      }),
    }));
    this.#emit({
      type: 'compactionEnd',
      status: result.status,
    });
    if (result.status !== 'completed') {
      throw result.error;
    }
  }

  async #requestModel(
    client: OpenAIClient,
    params: ResponseCreateParams,
  ): Promise<OpenAIResponse | null> {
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

  async #readStream(
    client: OpenAIClient,
    params: ResponseCreateParams,
    signal: AbortSignal,
  ): Promise<OpenAIResponse | null> {
    const stream = await client.stream(params, { signal });
    let response: OpenAIResponse | null = null;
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
      { tools: this.#tools },
      config,
      this.#prepareInput(this.#context.toInput()),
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
    response: OpenAIResponse, request: RequestInfo
  ): FunctionCall[] {
    this.#context.addResponse(response, request);
    this.#emitTextDone(response.output);
    return functionCalls(response.output);
  }

  #emitTextDone(output: OpenAIResponse['output']): void {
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
          parts.push({
            type: 'refusal',
            refusal: part.refusal,
          });
        } else {
          parts.push({
            type: 'outputText',
            text: part.text,
          });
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
      let result: ToolOutcome;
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
        this.#emit({
          type: 'toolStart',
          call: structuredClone(call),
        });
        result = await executeTool({
          tools: this.#tools,
          call,
          signal: this.signal,
        });
      }
      this.#context.addToolResult(call, result.output);
      this.#emit({
        type: 'toolEnd',
        call: structuredClone(call),
        ...result,
      });
      if (result.status === 'completed') {
        this.#guard.record(call, result.output);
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
    this.#emit({ type: 'done', result });
    this.stream.close();
    this.#resolve(result);
  }

  #emit(event: AgentEvent): void {
    if (this.#streaming) {
      this.stream.emit(event);
    }
  }

  async #withRequest<T>(
    operation: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const controller = new AbortController();
    this.#requestController = controller;
    const signal = AbortSignal.any([
      this.signal,
      controller.signal,
    ]);
    try {
      return await operation(signal);
    } finally {
      if (this.#requestController === controller) {
        this.#requestController = null;
      }
    }
  }
}
