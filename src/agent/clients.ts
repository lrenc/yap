import { createClient } from '../model/api/responses/client.ts';
import type { ResponsesClient } from '../model/api/responses/types.ts';
import { requireModel } from '../model/catalog.ts';
import { providers } from '../model/registry.ts';
import type { AgentModel } from '../model/types.ts';
import type { AgentSecrets } from './ports.ts';

export class ClientFactory {
  readonly #secrets: AgentSecrets;
  readonly #clients = new Map<
    string,
    { key: string; client: ResponsesClient }
  >();

  constructor(secrets: AgentSecrets) {
    this.#secrets = secrets;
  }

  async getClient(providerId: string): Promise<ResponsesClient> {
    const provider = providers.find(item => item.id === providerId);
    if (!provider) {
      throw new Error('Unknown Provider; check the model configuration.');
    }

    let key: string | undefined;
    try {
      key = await this.#secrets.getApiKey(provider.id);
    } catch (error) {
      this.#clients.delete(provider.id);
      throw error;
    }
    if (!key) {
      this.#clients.delete(provider.id);
      throw new Error(
        `Missing API Key for ${provider.name}. Set it with /config.`
      );
    }

    const cached = this.#clients.get(provider.id);
    if (cached?.key === key) {
      return cached.client;
    }

    this.#clients.delete(provider.id);
    const client = createClient({
      apiKey: key,
      baseURL: provider.baseURL,
      adapter: provider.adapter,
    });
    this.#clients.set(provider.id, { key, client });
    return client;
  }

  async getModel(modelId: string): Promise<AgentModel> {
    const model = requireModel(modelId);
    const provider = providers.find(item => item.id === model.providerId);
    if (!provider) {
      throw new Error('Unknown Provider; check the model configuration.');
    }
    return {
      id: model.id,
      providerId: provider.id,
      api: provider.api,
      contextWindow: model.contextWindow,
      params: structuredClone(model.params),
      reasoningEfforts: [...model.reasoningEfforts],
      client: await this.getClient(provider.id),
    };
  }
}
