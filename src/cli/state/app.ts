import { applyChatEvent, INITIAL_CHAT_STATE } from './chat.ts';
import type { SettingsState } from '@/settings/types.ts';
import type { ApprovalRequest, AppEvent, Panel, QueuedMessage } from '@/app/types.ts';
import type { QueueBlock } from '@/agent/admission.ts';
import type { ChatState } from './chat.ts';

export interface Feedback {
  id: number;
  level: 'info' | 'warning' | 'error';
  message: string;
}

export interface ContextStats {
  tokens: number;
  compactions: number;
}

export interface AppState {
  ready: boolean;
  settings: SettingsState | null;
  panel: Panel | null;
  toolWarning: string | null;
  feedback: readonly Feedback[];
  chat: ChatState;
  context: ContextStats;
  queuedMessages: readonly QueuedMessage[];
  blocked: QueueBlock | null;
  approval: ApprovalRequest | null;
  pending: number;
  nextFeedbackId: number;
}

const INITIAL_CONTEXT_STATS: ContextStats = {
  tokens: 0,
  compactions: 0,
};

export const INITIAL_APP_STATE: AppState = {
  ready: false,
  settings: null,
  panel: null,
  toolWarning: null,
  feedback: [],
  chat: INITIAL_CHAT_STATE,
  context: INITIAL_CONTEXT_STATS,
  queuedMessages: [],
  blocked: null,
  approval: null,
  pending: 0,
  nextFeedbackId: 1,
};

export function reduceAppEvent(
  state: AppState,
  event: AppEvent,
) {
  if (event.type === 'ready') {
    return { ...state, ready: true };
  }
  if (event.type === 'initialized') {
    return {
      ...state,
      feedback: state.feedback.filter(item => item.level !== 'error'),
    };
  }
  if (event.type === 'settings') {
    return { ...state, settings: event.state };
  }
  if (event.type === 'panel') {
    return { ...state, panel: event.panel };
  }
  if (event.type === 'toolWarning') {
    return { ...state, toolWarning: event.message };
  }
  if (event.type === 'notice') {
    const feedback: Feedback = {
      id: state.nextFeedbackId,
      level: event.level,
      message: event.message,
    };
    return {
      ...state,
      feedback: [...state.feedback.slice(-4), feedback],
      nextFeedbackId: state.nextFeedbackId + 1,
    };
  }
  if (event.type === 'inputQueue') {
    return {
      ...state,
      pending: event.pending,
      queuedMessages: event.messages,
      blocked: event.blocked,
    };
  }
  if (event.type === 'approval') {
    return { ...state, approval: event.request };
  }
  if (event.type === 'contextUsage') {
    return {
      ...state,
      context: {
        ...state.context,
        tokens: event.tokens,
      },
    };
  }
  if (event.type === 'userMessage') {
    const { queueId, ...chatEvent } = event;
    return {
      ...state,
      queuedMessages: state.queuedMessages.filter(
        message => message.id !== queueId,
      ),
      chat: applyChatEvent(state.chat, chatEvent),
    };
  }
  if (event.type === 'sessionBoundary') {
    return {
      ...state,
      context: INITIAL_CONTEXT_STATS,
      chat: applyChatEvent(state.chat, event),
    };
  }
  if (event.type === 'compactionStart') {
    return {
      ...state,
      context: {
        ...state.context,
        compactions: state.context.compactions + 1,
      },
      chat: applyChatEvent(state.chat, event),
    };
  }
  return {
    ...state,
    chat: applyChatEvent(state.chat, event),
  };
}
