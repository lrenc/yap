import type { QueueBlock } from '@/agent/admission.ts';
import type { AgentEvent } from '@/run/types.ts';
import type { SettingsState } from '@/settings/types.ts';
import type { ToolApprovalRequest } from '@/tools/types.ts';

export type Panel =
  | { type: 'model' }
  | { type: 'config' }
  | { type: 'prompt' }
  | { type: 'tools' };

export interface QueuedMessage {
  id: number;
  content: string;
}

export interface ApprovalRequest extends ToolApprovalRequest {
  id: number;
}

export type NoticeLevel = 'info' | 'warning' | 'error';

export type AppEvent =
  | {
    type: 'ready';
  }
  | {
    type: 'initialized';
  }
  | {
    type: 'settings';
    state: SettingsState;
  }
  | {
    type: 'panel';
    panel: Panel | null;
  }
  | {
      type: 'toolWarning';
      message: string | null;
    }
  | {
    type: 'notice';
    level: NoticeLevel;
    message: string;
  }
  | {
    type: 'approval';
    request: ApprovalRequest | null;
  }
  | {
    type: 'inputQueue';
    pending: number;
    blocked: QueueBlock | null;
    messages: readonly QueuedMessage[];
  }
  | {
    type: 'userMessage';
    queueId: number;
    content: string;
    runId: number;
    sessionId: number;
  }
  | (AgentEvent & {
    runId: number;
    sessionId: number;
  })
  | {
    type: 'sessionBoundary';
    sessionId: number;
  };

export type Listener = (event: AppEvent) => void;
