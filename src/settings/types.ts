import type { Model } from '../model/types.ts';

export type ApiKeyStatus = 'configured' | 'missing' | 'error';

export interface SettingsState {
  model: Model;
  reasoningEffort: string;
  customReasoningEffort: boolean;
  prompt: string | null;
  disabledTools: readonly string[];
  apiKeyStatuses: Readonly<Record<string, ApiKeyStatus>>;
}

export type SettingsListener = (state: SettingsState) => void;
