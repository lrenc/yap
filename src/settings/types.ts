import type { Model } from '@/model/types.ts';

export type ApiKeyStatus = 'configured' | 'missing' | 'error';

export interface SettingsState {
  model: Model;
  reasoningEffort: string | undefined;
  prompt: string | undefined;
  disabledTools: ReadonlySet<string>;
  apiKeyStatuses: Readonly<Record<string, ApiKeyStatus>>;
}

export type SettingsListener = (state: SettingsState) => void;
