import type { Model } from '@/model/types.ts';
import type { Config } from './schema.ts';
import type { ApiKeyStatus, SettingsState } from './types.ts';

export function createState(
  config: Config,
  models: readonly Model[],
  keys: Readonly<Record<string, ApiKeyStatus>>,
): SettingsState {
  const fallback = models[0];
  if (!fallback) {
    throw new Error('At least one model is required');
  }
  const model = models.find(item => item.id === config.activeModelId) ?? fallback;
  let reasoningEffort = config.modelSettings[model.id]?.reasoningEffort;
  if (reasoningEffort && !model.reasoningEfforts.includes(reasoningEffort)) {
    reasoningEffort = undefined;
  }

  return {
    model,
    reasoningEffort,
    prompt: config.activePrompt ?? null,
    disabledTools: new Set(config.disabledTools),
    apiKeyStatuses: keys,
  };
}
