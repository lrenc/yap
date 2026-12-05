import { join, resolve } from 'node:path';
import { Agent, type AgentOptions } from '@/agent/agent.ts';
import type {
  AdmissionResult,
  QueueBlock,
  RunAdmission,
} from '@/agent/admission.ts';
import type { AgentEvent } from '@/run/types.ts';
import { models as defaults } from '@/model/models.ts';
import type { Model } from '@/model/types.ts';
import { PromptStore } from '@/prompt/store.ts';
import { SettingsStore } from '@/settings/store.ts';
import { errorMessage } from '@/utils/error.ts';
import {
  checkToolRequirements,
  createTools,
  ToolResultStore,
  type Tool,
  type ToolApprovalRequest,
  type ToolRequirementIssue,
} from '@/tools/index.ts';
import { parse, panel, type Input } from './commands.ts';
import type {
  ApprovalRequest,
  AppEvent,
  Listener,
  Panel,
  QueuedMessage,
  NoticeLevel,
} from './types.ts';

interface Options {
  cwd?: string;
  directory?: string;
  models?: Model[];
  tools?: Tool[];
  settings?: SettingsStore;
  prompts?: PromptStore;
  results?: ToolResultStore;
  admitRun?: RunAdmission;
  clients?: AgentOptions['clients'];
}

type QueuedInput = Input & { id: number };
type MessageInput = Extract<QueuedInput, { type: 'message' }>;
type CommandInput = Extract<QueuedInput, { type: 'command' }>;
type PendingApproval = {
  id: number;
  request: ApprovalRequest;
  finish(approved: boolean): void;
};

/**
 * 编排输入队列、配置操作和 Agent 生命周期
 */
export class App {
  cwd: string;
  models: Model[];
  tools: Tool[];
  results: ToolResultStore;
  #settings: SettingsStore;
  #prompts: PromptStore;
  #agent: Agent;
  #admitRun: RunAdmission;
  #listeners = new Set<Listener>();
  #queue: QueuedInput[] = [];
  #runTasks = new Set<Promise<void>>();
  #idleWaiters = new Set<() => void>();
  #reportedWarnings = new Set<string>();
  #requirementWarning = '';
  #unavailableTools = new Set<string>();
  /*
   * 是否由当前 App 创建并负责清理结果存储
   */
  #ownsResults: boolean;

  #starting: Promise<void> | null = null;
  #nextInputId = 0;
  #panel: Panel | null = null;
  #blocked: QueueBlock | null = null;
  #admission: AbortController | null = null;
  #draining = false;
  #disposed = false;
  #ready = false;
  #generation = 0;
  #lastQueue = '';
  #approval: PendingApproval | null = null;
  #nextApprovalId = 0;

  /**
   * 创建应用并初始化运行时依赖
   */
  constructor(options: Options = {}) {
    this.cwd = resolve(options.cwd ?? process.cwd());
    this.models = options.models ?? defaults;
    this.#ownsResults = options.results === undefined;
    this.results = options.results ?? new ToolResultStore();
    this.tools = options.tools
      ? [...options.tools]
      : createTools({
        directory: this.cwd,
        results: this.results,
        approval: (request, signal) => (
          this.#requestApproval(request, signal)
        ),
      });
    this.#settings = options.settings ?? new SettingsStore(
      options.directory,
      this.models,
    );
    this.#prompts = options.prompts ?? new PromptStore(
      join(this.#settings.directory, 'prompts'),
    );
    this.#agent = new Agent({
      cwd: this.cwd,
      models: this.models,
      settings: this.#settings,
      tools: this.tools,
      prompts: this.#prompts,
      ...(options.clients === undefined ? {} : {
        clients: options.clients
      }),
      onNotice: (message, level) => (
        this.#notice(message, level)
      ),
    });
    this.#admitRun = options.admitRun ?? (
      context => this.#agent.admit(context)
    );
    this.#settings.subscribe(state => {
      this.#emit({ type: 'settings', state });
      this.#reportWarnings();
      if (this.#blocked) {
        this.#blocked = null;
        this.#publishQueue(true);
        this.#schedule();
      }
    });
  }

  /**
   * 返回当前队列中的输入数量
   */
  get pendingCount(): number {
    return this.#queue.length;
  }

  /**
   * 返回当前设置中启用的工具
   */
  get enabledTools(): readonly Tool[] {
    return this.#settingsEnabledTools().filter(tool => (
      !this.#unavailableTools.has(tool.name)
    ));
  }

  /**
   * 返回因系统依赖缺失而禁用的工具名称
   */
  get unavailableTools(): readonly string[] {
    return [...this.#unavailableTools].sort();
  }

  #settingsEnabledTools(): readonly Tool[] {
    let disabled: ReadonlySet<string>;
    try {
      disabled = new Set(this.#settings.state.disabledTools);
    } catch {
      disabled = new Set();
    }
    return this.tools.filter(tool => !disabled.has(tool.name));
  }

  /**
   * 加载设置和 Agent 运行依赖
   */
  start(): Promise<void> {
    if (!this.#starting) {
      this.#starting = this.#initialize().catch(error => {
        this.#starting = null;
        this.#notice(
          errorMessage(error, 'Cannot load settings'),
          'error',
        );
        this.#setReady();
      });
    }
    return this.#starting;
  }

  /**
   * 初始化设置、Prompt 和就绪状态
   */
  async #initialize(): Promise<void> {
    await this.#settings.load();
    this.#emit({ type: 'initialized' });
    await this.#checkRequirements();
    await this.#agent.prepare();
    this.#setReady();
  }

  /**
   * 订阅应用事件，并回放当前领域状态
   */
  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    this.#replay(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * 提交命令或消息并返回是否识别为命令
   */
  submit(raw: string): boolean {
    if (this.#disposed || !raw.trim()) {
      return false;
    }
    const input = parse(raw);
    if (
      input.type === 'command'
      && this.#canHandle()
    ) {
      this.#handleCommand(input.name);
      return true;
    }
    this.#queue.push({
      id: ++this.#nextInputId,
      ...input,
    });
    this.#publishQueue();
    this.#schedule();
    return input.type === 'command';
  }

  /**
   * 关闭当前面板并恢复输入处理
   */
  close(): void {
    this.#setPanel(null);
    this.#schedule();
  }

  /**
   * 取消当前运行、排队消息和未完成的接纳操作
   */
  cancel(): void {
    this.#generation += 1;
    this.#queue.length = 0;
    this.#blocked = null;
    this.#approval?.finish(false);
    this.#admission?.abort();
    this.#admission = null;
    this.#agent.cancel();
    this.#setPanel(null);
    this.#publishQueue(true);
    this.#settle();
  }

  /**
   * 响应当前等待中的工具审批请求
   */
  respondToApproval(id: number, approved: boolean): boolean {
    const pending = this.#approval;
    if (!pending || pending.id !== id) {
      return false;
    }
    pending.finish(approved);
    return true;
  }

  /**
   * 保存当前模型选择
   */
  setModel(modelId: string): Promise<void> {
    return this.#settings.setModel(modelId);
  }

  /**
   * 保存指定模型的推理强度
   */
  setReasoningEffort(
    modelId: string,
    effort: string | undefined,
  ): Promise<void> {
    return this.#settings.setReasoningEffort(modelId, effort);
  }

  /**
   * 保存指定提供者的 API Key
   */
  setApiKey(providerId: string, apiKey: string): Promise<void> {
    return this.#settings.setApiKey(providerId, apiKey);
  }

  /**
   * 清除指定提供者的 API Key
   */
  clearApiKey(providerId: string): Promise<void> {
    return this.#settings.clearApiKey(providerId);
  }

  /**
   * 保存当前选中的 Prompt
   */
  setActivePrompt(name: string | undefined): Promise<void> {
    return this.#settings.setPrompt(name ?? null);
  }

  /**
   * 创建新的 Prompt
   */
  createPrompt(name: string, content: string): Promise<void> {
    return this.#prompts.create(name, content);
  }

  /**
   * 更新已有的 Prompt
   */
  updatePrompt(name: string, content: string): Promise<void> {
    return this.#prompts.update(name, content);
  }

  /**
   * 删除 Prompt，并在需要时恢复默认 Prompt
   */
  async deletePrompt(name: string): Promise<void> {
    await this.#prompts.delete(name);
    if (this.#settings.state.prompt === name) {
      await this.#settings.setPrompt(null);
    }
  }

  /**
   * 列出可用的 Prompt 名称
   */
  listPrompts(): Promise<string[]> {
    return this.#prompts.list();
  }

  /**
   * 读取指定 Prompt 的内容
   */
  readPrompt(name: string): Promise<string | undefined> {
    return this.#prompts.read(name);
  }

  /**
   * 启用或禁用指定工具
   */
  async setToolEnabled(name: string, enabled: boolean): Promise<void> {
    if (!this.tools.some(tool => tool.name === name)) {
      throw new Error(`Unknown tool: ${name}`);
    }
    await this.#settings.setToolEnabled(name, enabled);
    await this.#checkRequirements();
  }

  /**
   * 等待队列、运行和面板处理全部空闲
   */
  whenIdle(): Promise<void> {
    if (this.#isIdle()) {
      return Promise.resolve();
    }
    return new Promise(resolve => {
      this.#idleWaiters.add(resolve);
    });
  }

  /**
   * 释放应用并清理其拥有的临时工具结果
   */
  async cleanup(): Promise<void> {
    this.dispose();
    await Promise.allSettled([...this.#runTasks]);
    if (this.#ownsResults) {
      await this.results.cleanup();
    }
  }

  /**
   * 释放应用、Agent 和事件监听器
   */
  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.cancel();
    this.#disposed = true;
    this.#agent.dispose();
    this.#listeners.clear();
    this.#settle();
  }

  /**
   * 判断命令是否可以绕过队列立即处理
   */
  #canHandle(): boolean {
    return this.#ready
      && this.#queue.length === 0
      && this.#runTasks.size === 0
      && !this.#draining
      && this.#panel === null;
  }

  /**
   * 在队列可运行时启动异步排空任务
   */
  #schedule(): void {
    if (
      this.#disposed
      || this.#draining
      || this.#queue.length === 0
      || this.#panel !== null
      || this.#approval !== null
      || (
        this.#blocked !== null
        && this.#nextCommandIndex() < 0
      )
    ) {
      return;
    }
    this.#draining = true;
    void Promise.resolve().then(() => this.#drain());
  }

  /**
   * 按顺序处理命令、接纳消息并启动 Run
   */
  async #drain(): Promise<void> {
    try {
      while (!this.#disposed) {
        await this.start();
        if (this.#disposed || this.#panel !== null) {
          break;
        }
        const item = this.#queue[0];
        if (!item) {
          break;
        }
        if (item.type === 'command') {
          this.#queue.shift();
          this.#publishQueue(true);
          await this.#waitForRuns();
          this.#handleCommand(item.name);
          continue;
        }
        if (this.#blocked) {
          const command = this.#takeCommand();
          if (!command) {
            break;
          }
          await this.#waitForRuns();
          this.#handleCommand(command.name);
          continue;
        }
        if (!(await this.#admit(item))) {
          break;
        }
      }
    } catch (error) {
      this.#notice(
        errorMessage(error, 'Cannot process input.'),
        'error',
      );
    } finally {
      this.#draining = false;
      this.#publishQueue(true);
      if (this.#queue.length > 0 && !this.#disposed) {
        this.#schedule();
      }
      this.#settle();
    }
  }

  /**
   * 执行 Run 接纳并处理就绪、阻塞或拒绝结果
   */
  async #admit(item: MessageInput): Promise<boolean> {
    const generation = this.#generation;
    const controller = new AbortController();
    this.#admission?.abort();
    this.#admission = controller;
    let result: AdmissionResult;
    try {
      result = await Promise.resolve(this.#admitRun({
        input: item.text,
        signal: controller.signal,
      }));
    } catch (error) {
      result = { type: 'rejected', error };
    } finally {
      if (this.#admission === controller) {
        this.#admission = null;
      }
    }
    if (this.#disposed || generation !== this.#generation) {
      return false;
    }
    if (result.type === 'blocked') {
      this.#blocked = result.block;
      this.#publishQueue(true);
      return false;
    }
    if (result.type === 'rejected') {
      this.#queue.shift();
      this.#publishQueue(true);
      this.#notice(
        errorMessage(result.error, 'Cannot start the conversation.'),
        'error',
      );
      return true;
    }
    this.#queue.shift();
    this.#blocked = null;
    this.#publishQueue(true);
    this.#startRun(item);
    return true;
  }

  /**
   * 执行面板命令或切换 Session
   */
  #handleCommand(name: CommandInput['name']): void {
    if (name === '/new') {
      const sessionId = this.#agent.newSession();
      if (sessionId !== undefined) {
        this.#emit({
          type: 'sessionBoundary',
          sessionId,
        });
      }
      return;
    }
    this.#setPanel(panel(name));
  }

  /**
   * 启动 Run 并持续消费其事件流
   */
  #startRun(item: MessageInput): void {
    let run: ReturnType<Agent['runStream']>;
    try {
      run = this.#agent.runStream(item.text);
    } catch (error) {
      this.#notice(
        errorMessage(error, 'Cannot start the conversation.'),
        'error',
      );
      return;
    }
    const task = this.#consume(
      run.stream,
      item.text,
      run.runId,
      run.sessionId,
      item.id,
    ).finally(() => {
      this.#runTasks.delete(task);
      this.#publishQueue(true);
      this.#settle();
    });
    this.#runTasks.add(task);
    void task.catch(() => {});
  }

  /**
   * 将 Run 事件转换为带 Session 和 Run 标识的应用事件
   */
  async #consume(
    stream: AsyncIterableIterator<AgentEvent>,
    content: string,
    runId: number,
    sessionId: number,
    queueId: number,
  ): Promise<void> {
    let finished = false;
    let started = false;
    const start = (): void => {
      if (started) {
        return;
      }
      started = true;
      this.#emit({
        type: 'userMessage',
        queueId,
        content,
        runId,
        sessionId,
      });
    };
    try {
      for await (const event of stream) {
        start();
        if (event.type === 'done') {
          finished = true;
        }
        this.#emit({ ...event, runId, sessionId });
      }
      if (!finished) {
        throw new Error('Conversation ended without a result.');
      }
    } catch (error) {
      if (!finished) {
        start();
        this.#emit({
          type: 'done',
          result: {
            stopReason: 'error',
            response: null,
            turns: 0,
            error,
          },
          runId,
          sessionId,
        });
      }
    }
  }

  /**
   * 等待所有活跃 Run 结束
   */
  async #waitForRuns(): Promise<void> {
    while (this.#runTasks.size > 0) {
      await Promise.allSettled([...this.#runTasks]);
    }
  }

  /**
   * 从阻塞队列中取出下一条命令
   */
  #takeCommand(): CommandInput | null {
    const index = this.#nextCommandIndex();
    if (index < 0) {
      return null;
    }
    const [item] = this.#queue.splice(index, 1);
    this.#publishQueue(true);
    return item?.type === 'command' ? item : null;
  }

  /**
   * 查找队列中可绕过阻塞消息的命令
   */
  #nextCommandIndex(): number {
    for (let index = 1; index < this.#queue.length; index += 1) {
      if (this.#queue[index]?.type === 'command') {
        return index;
      }
    }
    return -1;
  }

  /**
   * 发布一条用户可见通知
   */
  #notice(
    message: string,
    level: NoticeLevel,
  ): void {
    this.#emit({ type: 'notice', level, message });
  }

  /**
   * 发起通用工具审批并等待用户决定或运行取消
   */
  #requestApproval(
    request: ToolApprovalRequest,
    signal: AbortSignal,
  ): Promise<boolean> {
    signal.throwIfAborted();
    if (this.#approval) {
      throw new Error('Another tool approval is already pending');
    }
    const id = ++this.#nextApprovalId;
    return new Promise(resolve => {
      const finish = (approved: boolean): void => {
        if (this.#approval?.id !== id) {
          return;
        }
        this.#approval = null;
        signal.removeEventListener('abort', onAbort);
        this.#emit({ type: 'approval', request: null });
        resolve(approved);
        this.#schedule();
      };
      const onAbort = (): void => finish(false);
      const prompt: ApprovalRequest = {
        id,
        title: request.title,
        ...(request.detail === undefined
          ? {}
          : { detail: request.detail }),
      };
      this.#approval = { id, request: prompt, finish };
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) {
        finish(false);
        return;
      }
      this.#emit({
        type: 'approval',
        request: prompt,
      });
    });
  }

  /**
   * 发布尚未报告过的设置警告
   */
  #reportWarnings(): void {
    for (const warning of this.#settings.warnings) {
      if (!this.#reportedWarnings.has(warning)) {
        this.#reportedWarnings.add(warning);
        this.#notice(warning, 'warning');
      }
    }
  }

  /**
   * 检查启用工具依赖的系统命令并发布变化
   */
  async #checkRequirements(): Promise<void> {
    const issues = await checkToolRequirements(
      this.#settingsEnabledTools(),
    );
    this.#unavailableTools = new Set(
      issues.flatMap(issue => issue.tools),
    );
    this.#agent.setUnavailableTools(this.#unavailableTools);
    const message = requirementMessage(issues);
    if (message === this.#requirementWarning) {
      return;
    }
    this.#requirementWarning = message;
    this.#emit({
      type: 'toolWarning',
      message: message || null,
    });
  }

  /**
   * 在队列状态变化时发布快照
   */
  #publishQueue(force = false): void {
    const event = this.#queueEvent();
    const key = JSON.stringify([event.messages, event.blocked]);
    if (!force && key === this.#lastQueue) {
      return;
    }
    this.#lastQueue = key;
    this.#emit(event);
  }

  /**
   * 创建当前输入队列的事件快照
   */
  #queueEvent(): Extract<AppEvent, { type: 'inputQueue' }> {
    const messages: QueuedMessage[] = this.#queue
      .filter((item): item is MessageInput => item.type === 'message')
      .map(item => ({ id: item.id, content: item.text }));
    return {
      type: 'inputQueue',
      pending: this.#queue.length,
      messages,
      blocked: this.#blocked,
    };
  }

  /**
   * 判断应用是否已经空闲
   */
  #isIdle(): boolean {
    if (this.#disposed) {
      return true;
    }
    if (this.#draining || this.#runTasks.size > 0 || this.#panel) {
      return false;
    }
    if (this.#blocked) {
      return this.#nextCommandIndex() < 0;
    }
    return this.#queue.length === 0;
  }

  /**
   * 在应用进入空闲状态时唤醒等待者
   */
  #settle(): void {
    if (!this.#isIdle()) {
      return;
    }
    for (const resolve of this.#idleWaiters) {
      resolve();
    }
    this.#idleWaiters.clear();
  }

  /**
   * 更新当前面板并发布事件
   */
  #setPanel(panel: Panel | null): void {
    this.#panel = panel;
    this.#emit({ type: 'panel', panel });
  }

  /**
   * 标记应用已就绪并发布一次事件
   */
  #setReady(): void {
    if (this.#ready) {
      return;
    }
    this.#ready = true;
    this.#emit({ type: 'ready' });
  }

  /**
   * 向新订阅者回放当前领域状态
   */
  #replay(listener: Listener): void {
    const send = (event: AppEvent): void => {
      try {
        listener(event);
      } catch { }
    };
    try {
      send({
        type: 'settings',
        state: this.#settings.state,
      });
    } catch { }
    send({
      type: 'panel',
      panel: this.#panel,
    });
    send({
      type: 'toolWarning',
      message: this.#requirementWarning || null,
    });
    send({
      type: 'approval',
      request: this.#approval?.request ?? null,
    });
    send(this.#queueEvent());
    if (this.#ready) {
      send({ type: 'ready' });
    }
  }

  /**
   * 向所有监听器发布应用事件
   */
  #emit(event: AppEvent): void {
    if (this.#disposed) {
      return;
    }
    for (const listener of this.#listeners) {
      try {
        listener(event);
      } catch {}
    }
  }
}

function requirementMessage(
  issues: readonly ToolRequirementIssue[],
): string {
  if (issues.length === 0) {
    return '';
  }
  const details = issues.map(issue => {
    const dependency = issue.name ?? issue.command;
    return `${dependency} for ${issue.tools.join(', ')} (disabled)`;
  });
  return `Missing ${details.join('; ')}; `
    + 'install and restart to re-enable.';
}
