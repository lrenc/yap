import { createClient } from './api/responses/index.ts';
import { requireProvider } from './registry.ts';
import type { ResponsesClient } from './api/responses/index.ts';
import type { Fetch } from './transport/http.ts';

interface Options {
  fetch?: Fetch;
}

/**
 * 根据 provider 配置创建 Responses 客户端
 */
export function createProviderClient(
  providerId: string,
  apiKey: string,
  options: Options = {},
): ResponsesClient {
  const provider = requireProvider(providerId);
  return createClient({
    apiKey,
    baseURL: provider.baseURL,
    adapter: provider.adapter,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
}
