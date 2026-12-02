import { join, resolve } from 'node:path';
import { ClientFactory } from './clients.ts';
import { models as defaultModels } from '../model/models.ts';
import { DEFAULT_PROMPT } from '../prompt/default.ts';
import { PromptStore } from '../prompt/store.ts';
import { Session } from '../session/session.ts';
import { SettingsStore } from '../settings/store.ts';
import type { AdmissionContext, AdmissionResult } from './admission.ts';
import type { Model } from '../model/types.ts';
import type { RunConfigSnapshot } from '../run/types.ts';
import type { SessionRun } from '../session/types.ts';
import type { Tool } from '../tools/types.ts';

type NoticeLevel = 'info' | 'warning' | 'error';

export interface AgentOptions {
  cwd?: string;
  settings?: SettingsStore;
  prompts?: PromptStore;
  models?: readonly Model[];
  tools?: readonly Tool[];
  clients?: Pick<ClientFactory, 'getModel'>;
  onNotice?: (message: string, level: NoticeLevel) => void;
}

export interface AgentRun extends SessionRun {
  sessionId: number;
}

/**
 * 管理 Agent 配置、当前 Session 与 Run 的生命周期
 */
export class Agent {
  cwd: string;
  models: readonly Model[];
  tools: readonly Tool[];

  #settings: SettingsStore;
  #prompts: PromptStore;
  #clients: Pick<ClientFactory, 'getModel'>;
  #onNotice: (message: string, level: NoticeLevel) => void;
  #warnings = new Set<string>();
  #unavailableTools = new Set<string>();

  #session: Session | null = null;
  #nextSessionId = 0;
  #nextRunId = 0;
  #missingPrompt: string | undefined;
  #disposed = false;

  /**
   * 创建 Agent 并初始化运行时依赖
   */
  constructor(options: AgentOptions) {
    this.cwd = resolve(options.cwd ?? process.cwd());
    this.#settings = options.settings ?? new SettingsStore();
    this.#prompts = options.prompts ?? new PromptStore(
      join(this.#settings.directory, 'prompts'),
    );
    this.models = options.models ?? defaultModels;
    this.tools = [...(options.tools ?? [])];
    assertUnique(this.models.map(model => model.id), 'Model IDs');
    assertUnique(this.tools.map(tool => tool.name), 'Tool names');
    this.#clients = options.clients ?? new ClientFactory(
      this.#settings,
      this.models,
    );
    this.#onNotice = options.onNotice ?? (() => {});
  }

  /**
   * 判断指定提供者是否已配置 API Key
   */
  #hasApiKey(providerId: string): boolean {
    try {
      return Boolean(this.#settings.getApiKey(providerId));
    } catch {
      return false;
    }
  }

  /**
   * 检查当前配置是否允许接收新的 Run
   */
  async admit(context: AdmissionContext): Promise<AdmissionResult> {
    this.#assertActive();
    context.signal.throwIfAborted();
    let model: Model | null = null;
    try {
      const id = this.#settings.state.model.id;
      model = this.models.find(item => item.id === id) ?? null;
    } catch (error) {
      return { type: 'rejected', error };
    }
    if (!model) {
      return {
        type: 'rejected',
        error: new Error('Unknown model; select a model with /model.'),
      };
    }
    if (!this.#hasApiKey(model.providerId)) {
      return {
        type: 'blocked',
        block: {
          type: 'missingApiKey',
          message: 'waiting for API key',
        },
      };
    }
    return { type: 'ready' };
  }

  /**
   * 预加载当前选中的 Prompt
   */
  async prepare(): Promise<void> {
    this.#assertActive();
    await this.#loadPrompt(this.#settings.state.prompt);
  }

  /**
   * 更新当前运行中不可用的工具
   */
  setUnavailableTools(names: Iterable<string>): void {
    this.#unavailableTools = new Set(names);
  }

  /**
   * 提交用户消息并返回 Session、Run 和事件流
   */
  runStream(input: string): AgentRun {
    this.#assertActive();
    if (!input.trim()) {
      throw new Error('Message must not be empty');
    }
    const session = this.#session ??= new Session({
      id: ++this.#nextSessionId,
      resolveRunConfig: signal => this.#resolveConfig(signal),
      allocateRunId: () => ++this.#nextRunId,
    });
    const submitted = session.submitStream(input);
    return {
      sessionId: session.id,
      runId: submitted.runId,
      stream: submitted.stream,
    };
  }

  /**
   * 结束当前 Session 并返回其 ID
   */
  newSession(): number | undefined {
    this.#assertActive();
    const session = this.#session;
    if (!session) {
      return undefined;
    }
    session.cancel();
    this.#session = null;
    return session.id;
  }

  /**
   * 取消当前 Session 中运行和排队中的任务
   */
  cancel(): void {
    if (!this.#disposed) {
      this.#session?.cancel();
    }
  }

  /**
   * 释放 Agent 并取消当前 Session
   */
  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    const session = this.#session;
    this.#session = null;
    session?.cancel();
  }

  /**
   * 为 Run 生成一次性的配置快照
   */
  async #resolveConfig(signal: AbortSignal): Promise<RunConfigSnapshot> {
    signal.throwIfAborted();
    const state = this.#settings.state;
    const modelId = state.model.id;
    const disabled = new Set([
      ...state.disabledTools,
      ...this.#unavailableTools,
    ]);
    const tools = this.tools.filter(tool => !disabled.has(tool.name));
    const content = await this.#loadPrompt(state.prompt, signal);
    signal.throwIfAborted();
    const instructions = content || DEFAULT_PROMPT;
    const reasoningEffort = state.customReasoningEffort
      ? state.reasoningEffort
      : undefined;
    return {
      model: await this.#clients.getModel(modelId),
      instructions,
      tools,
      ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    };
  }

  /**
   * 读取选中的 Prompt，不存在或读取失败时返回 undefined
   */
  async #loadPrompt(
    name: string | null,
    signal?: AbortSignal,
  ): Promise<string | undefined> {
    if (name === null) {
      this.#missingPrompt = undefined;
      return;
    }
    try {
      const content = await this.#prompts.read(name);
      signal?.throwIfAborted();
      if (content === undefined && this.#missingPrompt !== name) {
        this.#notify(
          `Prompt "${name}" is missing; using default.`,
          'warning',
          false,
        );
      }
      this.#missingPrompt = content === undefined ? name : undefined;
      return content;
    } catch (error) {
      signal?.throwIfAborted();
      this.#notify(
        error instanceof Error ? error.message : 'Cannot read the Prompt.',
        'error',
      );
      return;
    }
  }

  /**
   * 向观察者发送带级别且可去重的通知
   */
  #notify(
    message: string,
    level: NoticeLevel,
    once = true,
  ): void {
    const key = `${level}:${message}`;
    if (once && this.#warnings.has(key)) {
      return;
    }
    this.#warnings.add(key);
    try {
      this.#onNotice(message, level);
    } catch {
      // Observers own their errors.
    }
  }

  /**
   * 确保 Agent 尚未被释放
   */
  #assertActive(): void {
    if (this.#disposed) {
      throw new Error('Agent has been disposed');
    }
  }
}

/**
 * 校验标识符列表不包含重复项
 */
function assertUnique(values: readonly string[], name: string): void {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      throw new Error(`${name} must be unique`);
    }
    seen.add(value);
  }
}
