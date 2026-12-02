import { deepseek } from './providers/deepseek.ts';
import { zhipu } from './providers/zhipu.ts';
import type { Provider } from './types.ts';

export const providers: readonly Provider[] = [
  deepseek,
  zhipu,
];

/**
 * 按 provider ID 查找 provider，不存在时返回 undefined
 */
export function findProvider(id: string): Provider | undefined {
  return providers.find(provider => provider.id === id);
}

/**
 * 按 provider ID 返回 provider，不存在时抛出错误
 */
export function requireProvider(id: string): Provider {
  const provider = findProvider(id);
  if (!provider) {
    throw new Error(`Unknown provider: ${id}`);
  }
  return provider;
}
