import { homedir } from 'node:os';
import { join } from 'node:path';
import { models as defaultModels } from '@/model/models.ts';
import { readJson, writeJsonAtom } from '@/utils/file.ts';
import { ensureDirectory, repairPermissions } from '@/utils/secure.ts';
import { createState } from './state.ts';
import {
  apiKeySchema,
  configSchema,
  promptNameSchema,
  secretSchema,
  toolNameSchema,
  type Config,
  type Secret,
} from './schema.ts';
import type { Model } from '@/model/types.ts';
import type { ApiKeyStatus, SettingsListener, SettingsState } from './types.ts';

export class SettingsStore {
  /**
   * 根目录
   */
  directory: string;
  /**
   * 配置文件路径
   */
  configPath: string;
  /**
   * 密钥文件路径
   */
  secretPath: string;
  /**
   * 可用模型列表
   */
  models: Model[];
  /**
   * 当前持久化配置
   */
  #config: Config | null = null;
  /**
   * 当前持久化密钥
   */
  #secret: Secret | null = null;
  /**
   * 当前有效设置状态
   */
  #state: SettingsState | null = null;
  /**
   * 密钥加载是否失败
   */
  #secretFailed = false;
  /**
   * 当前加载和权限警告
   */
  #warnings: string[] = [];
  /**
   * 设置状态监听器
   */
  #listeners = new Set<SettingsListener>();
  /**
   * 串行操作队列
   */
  #queue: Promise<unknown> = Promise.resolve();

  /**
   * 创建设置存储
   */
  constructor(
    directory = join(homedir(), '.yap'),
    models: Model[] = defaultModels,
  ) {
    this.directory = directory;
    this.models = models;
    this.configPath = join(directory, 'config.json');
    this.secretPath = join(directory, 'secrets.json');
  }

  /**
   * 返回当前有效设置状态
   */
  get state(): SettingsState {
    if (!this.#state) {
      throw new Error('Settings are not loaded');
    }
    return this.#state;
  }

  /**
   * 返回加载和权限修复警告
   */
  get warnings(): readonly string[] {
    return [...this.#warnings];
  }

  /**
   * 加载配置文件和密钥文件
   */
  load(): Promise<void> {
    return this.#enqueue(async () => {
      const warnings = await Promise.all([
        repairPermissions(this.directory, 0o700),
        repairPermissions(this.configPath, 0o600),
        repairPermissions(this.secretPath, 0o600),
      ]);
      this.#warnings = warnings.filter(
        (item): item is string => item !== undefined,
      );

      try {
        this.#config = await readJson(this.configPath, value => (
          configSchema.parse(value)
        )) ?? configSchema.parse({});
      } catch (error) {
        throw new Error(
          `Cannot load settings ${this.configPath}`, {
          cause: error,
        });
      }

      try {
        this.#secret = await readJson(this.secretPath, value => (
          secretSchema.parse(value)
        )) ?? secretSchema.parse({});
        this.#secretFailed = false;
      } catch (error) {
        this.#secret = secretSchema.parse({});
        this.#secretFailed = true;
        this.#warnings.push(
          `Cannot load secrets ${this.secretPath}`
        );
      }
      this.#updateState();
    });
  }

  /**
   * 订阅设置状态变化
   */
  subscribe(listener: SettingsListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * 获取指定提供者的 API Key
   */
  getApiKey(provider: string): string | undefined {
    return this.#requireSecret().providers[provider]?.apiKey;
  }

  /**
   * 保存当前模型 ID
   */
  setModel(id: string): Promise<void> {
    return this.#enqueue(async () => {
      this.#requireModel(id);
      const config = this.#requireConfig();
      await this.#saveConfig({
        ...config,
        activeModelId: id,
      });
    });
  }

  /**
   * 保存或清除模型的推理强度
   */
  setReasoningEffort(id: string, effort: string | undefined): Promise<void> {
    return this.#enqueue(async () => {
      const model = this.#requireModel(id);
      if (
        effort !== undefined
        && !model.reasoningEfforts.includes(effort)
      ) {
        throw new Error(
          `Unsupported reasoning effort: ${effort}`
        );
      }
      const config = this.#requireConfig();
      const settings = { ...config.modelSettings[id] };
      if (effort === undefined) {
        delete settings.reasoningEffort;
      } else {
        settings.reasoningEffort = effort;
      }
      const modelSettings = { ...config.modelSettings };
      if (Object.keys(settings).length === 0) {
        delete modelSettings[id];
      } else {
        modelSettings[id] = settings;
      }
      await this.#saveConfig({
        ...config, modelSettings,
      });
    });
  }

  /**
   * 保存或清除当前 Prompt 名称
   */
  setPrompt(name: string | null): Promise<void> {
    return this.#enqueue(async () => {
      if (name !== null) {
        try {
          promptNameSchema.parse(name);
        } catch {
          throw new Error('Invalid prompt name');
        }
      }
      const config = this.#requireConfig();
      await this.#saveConfig({
        ...config,
        activePrompt: name,
      });
    });
  }

  /**
   * 启用或禁用指定工具
   */
  setToolEnabled(name: string, enabled: boolean): Promise<void> {
    return this.#enqueue(async () => {
      let value: string;
      try {
        value = toolNameSchema.parse(name);
      } catch {
        throw new Error('Tool name must not be empty');
      }
      const config = this.#requireConfig();
      const disabledTools = new Set(config.disabledTools);
      if (enabled) {
        disabledTools.delete(value);
      } else {
        disabledTools.add(value);
      }
      await this.#saveConfig({
        ...config,
        disabledTools: [...disabledTools],
      });
    });
  }

  /**
   * 保存指定提供者的 API Key
   */
  setApiKey(provider: string, key: string): Promise<void> {
    return this.#enqueue(async () => {
      this.#checkProvider(provider);
      try {
        apiKeySchema.parse(key);
      } catch {
        throw new Error('API key must not be empty');
      }
      const secret = this.#requireSecret();
      await this.#saveSecret({
        ...secret,
        providers: {
          ...secret.providers,
          [provider]: { apiKey: key },
        },
      });
    });
  }

  /**
   * 清除指定提供者的 API Key
   */
  clearApiKey(provider: string): Promise<void> {
    return this.#enqueue(async () => {
      this.#checkProvider(provider);
      const secret = this.#requireSecret();
      const providers = { ...secret.providers };
      delete providers[provider];
      await this.#saveSecret({
        ...secret,
        providers,
      });
    });
  }

  /**
   * 持久化配置并刷新状态
   */
  async #saveConfig(config: Config): Promise<void> {
    await ensureDirectory(this.directory);
    try {
      const canonical = configSchema.parse(config);
      await writeJsonAtom(this.configPath, canonical);
      this.#config = canonical;
    } catch (error) {
      throw new Error(`Cannot save settings ${this.configPath}`, {
        cause: error,
      });
    }
    this.#updateState();
  }

  /**
   * 持久化密钥并刷新状态
   */
  async #saveSecret(secret: Secret): Promise<void> {
    await ensureDirectory(this.directory);
    try {
      const canonical = secretSchema.parse(secret);
      await writeJsonAtom(this.secretPath, canonical);
      this.#secret = canonical;
    } catch (error) {
      throw new Error(`Cannot save secrets ${this.secretPath}`, {
        cause: error,
      });
    }
    this.#secretFailed = false;
    this.#warnings = this.#warnings.filter(
      item => !item.includes(this.secretPath),
    );
    this.#updateState();
  }

  /**
   * 重新创建状态并通知订阅者
   */
  #updateState(): void {
    this.#state = createState(
      this.#requireConfig(),
      this.models,
      this.#apiKeyStatuses(),
    );
    for (const listener of this.#listeners) {
      listener(this.#state);
    }
  }

  /**
   * 汇总所有提供者的 API Key 状态
   */
  #apiKeyStatuses(): Readonly<Record<string, ApiKeyStatus>> {
    const keys: Record<string, ApiKeyStatus> = {};
    for (const model of this.models) {
      const key = this.#requireSecret()
        .providers[model.providerId]
        ?.apiKey;
      if (this.#secretFailed) {
        keys[model.providerId] = 'error';
      } else if (key) {
        keys[model.providerId] = 'configured';
      } else {
        keys[model.providerId] = 'missing';
      }
    }
    return keys;
  }

  /**
   * 返回指定模型，不存在时抛出错误
   */
  #requireModel(id: string): Model {
    const model = this.models.find(item => item.id === id);
    if (!model) {
      throw new Error(`Unknown model: ${id}`);
    }
    return model;
  }

  /**
   * 校验提供者是否存在
   */
  #checkProvider(provider: string): void {
    if (!this.models.some(model => model.providerId === provider)) {
      throw new Error(`Unknown provider: ${provider}`);
    }
  }

  /**
   * 返回已加载的配置
   */
  #requireConfig(): Config {
    if (!this.#config) {
      throw new Error('Settings are not loaded');
    }
    return this.#config;
  }

  /**
   * 返回已加载的密钥
   */
  #requireSecret(): Secret {
    if (!this.#secret) {
      throw new Error('Settings are not loaded');
    }
    return this.#secret;
  }

  /**
   * 串行执行状态操作
   */
  #enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(operation);
    this.#queue = result.catch(() => {});
    return result;
  }
}
