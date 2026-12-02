import { requireProvider } from '../model/registry.ts';
import { createProviderClient } from '../model/client.ts';
import type { ResponsesClient } from '../model/api/responses/types.ts';
import type { AgentModel, Model } from '../model/types.ts';
import type { SettingsStore } from '../settings/store.ts';

interface CachedClient {
  key: string;
  client: ResponsesClient;
}

/**
 * 根据当前设置创建并缓存 provider 客户端
 */
export class ClientFactory {
  #settings: SettingsStore;
  #models: readonly Model[];
  #cache = new Map<string, CachedClient>();

  constructor(settings: SettingsStore, models: readonly Model[]) {
    this.#settings = settings;
    this.#models = models;
  }

  async getModel(modelId: string): Promise<AgentModel> {
    const model = this.#models.find(item => item.id === modelId);
    if (!model) {
      throw new Error('Unknown model; select a model with /model.');
    }
    const provider = requireProvider(model.providerId);
    const client = await this.getClient(provider.id);
    return {
      id: model.id,
      name: model.name,
      providerId: model.providerId,
      api: provider.api,
      contextWindow: model.contextWindow,
      reasoningEfforts: [...model.reasoningEfforts],
      params: structuredClone(model.params),
      compaction: structuredClone(model.compaction),
      client,
    };
  }

  async getClient(providerId: string): Promise<ResponsesClient> {
    const provider = requireProvider(providerId);
    const key = this.#settings.getApiKey(provider.id);
    if (!key) {
      this.#cache.delete(provider.id);
      throw new Error(
        `Missing API Key for ${provider.name}. Set it with /config.`,
      );
    }
    const cached = this.#cache.get(provider.id);
    if (cached?.key === key) {
      return cached.client;
    }
    const client = createProviderClient(provider.id, key);
    this.#cache.set(provider.id, { key, client });
    return client;
  }
}
