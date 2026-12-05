import type {
  AgentEvent,
  AgentResult,
  ToolSummary,
  ToolOutcome,
} from '@/run/types.ts';
import { errorMessage } from '@/utils/error.ts';

export type UserMessageStatus =
  | 'queued'
  | 'blocked'
  | 'running'
  | 'completed'
  | 'failed'
  | 'stopped';

export type ToolStatus = ToolOutcome['status'];

export interface ToolView extends ToolSummary {
  durationMs?: number;
  preview?: string;
}

export type ChatEntry =
  | {
    id: string;
    type: 'user';
    content: string;
    status: UserMessageStatus;
  }
  | {
    id: string;
    type: 'assistant';
    content: string;
    refusal: boolean;
  }
  | {
    id: string;
    type: 'tool';
    name: string;
    status: ToolStatus;
    view: ToolView;
  }
  | {
    id: string;
    type: 'notice';
    level: 'info' | 'warning' | 'error';
    message: string;
  };

interface ActiveResponse {
  id: string;
  runId: number;
  turn: number;
  text: string;
  refusal: boolean;
}

export type ChatActivity =
  | { type: 'thinking'; startedAt: number }
  | { type: 'compacting'; startedAt: number }
  | {
    type: 'tool';
    name: string;
    callId: string;
    target?: string;
    args: ToolSummary['args'];
    startedAt: number;
    hideDuration?: boolean;
    durationMs?: number;
  };

export interface ChatState {
  completed: ChatEntry[];
  active: ActiveResponse | null;
  activity: ChatActivity | null;
}

type AgentChatEvent = Exclude<
  AgentEvent,
  { type: 'contextUsage' }
>;

export type ChatEvent =
  | {
    type: 'userMessage';
    content: string;
    runId: number;
    sessionId: number;
  }
  | (AgentChatEvent & {
    runId: number;
    sessionId: number;
  })
  | {
    type: 'sessionBoundary';
    sessionId: number;
  };

export const INITIAL_CHAT_STATE: ChatState = {
  completed: [],
  active: null,
  activity: null,
};

export function applyChatEvent(
  state: ChatState,
  event: ChatEvent,
): ChatState {
  switch (event.type) {
    case 'compactionStart': {
      return {
        ...state,
        activity: {
          type: 'compacting',
          startedAt: event.startedAt,
        },
      };
    }
    case 'compactionEnd': {
      return state.activity?.type === 'compacting'
        ? {
          ...state,
          activity: null,
        }
        : state;
    }
    case 'userMessage': {
      return appendItem(state, {
        id: userId(event.sessionId, event.runId),
        type: 'user',
        content: event.content,
        status: 'running',
      });
    }
    case 'turnStart': {
      return {
        ...state,
        activity: {
          type: 'thinking',
          startedAt: event.startedAt,
        },
      };
    }
    case 'textDelta': {
      return updateActive(state, event, false);
    }
    case 'refusalDelta': {
      return updateActive(state, event, true);
    }
    case 'textDone': {
      return finishText(state, event);
    }
    case 'toolStart': {
      return {
        ...state,
        activity: {
          type: 'tool',
          name: event.call.name,
          callId: event.call.call_id,
          ...(event.info.target === undefined
            ? {}
            : { target: event.info.target }),
          args: [...event.info.args],
          startedAt: event.startedAt,
          ...(event.info.hideDuration === true
            ? { hideDuration: true }
            : {}),
        },
      };
    }
    case 'toolDurationStart': {
      if (
        state.activity?.type !== 'tool'
        || state.activity.callId !== event.call.call_id
      ) {
        return state;
      }
      return {
        ...state,
        activity: {
          ...state.activity,
          startedAt: event.startedAt,
          hideDuration: false,
        },
      };
    }
    case 'toolDurationEnd': {
      if (
        state.activity?.type !== 'tool'
        || state.activity.callId !== event.call.call_id
      ) {
        return state;
      }
      return {
        ...state,
        activity: {
          ...state.activity,
          durationMs: event.durationMs,
        },
      };
    }
    case 'toolEnd': {
      const current = state.activity?.type === 'tool'
        && state.activity.callId === event.call.call_id
        ? state.activity
        : undefined;
      const preview = event.status === 'completed'
        ? undefined
        : previewToolOutput(event.output);
      return {
        ...appendItem(state, {
          id: `tool:${event.sessionId}:${event.runId}:${event.call.call_id}`,
          type: 'tool',
          name: event.call.name,
          status: event.status,
          view: {
            ...event.info,
            args: [...event.info.args],
            facts: [...event.info.facts],
            ...(event.durationMs === undefined
              ? {}
              : { durationMs: event.durationMs }),
            ...(event.info.diff === undefined
              ? {}
              : { diff: structuredClone(event.info.diff) }),
            ...(preview === undefined ? {} : { preview }),
          },
        }),
        activity: current ? null : state.activity,
      };
    }
    case 'done': {
      return finishRun(state, event);
    }
    case 'sessionBoundary': {
      return {
        completed: [],
        active: null,
        activity: null,
      };
    }
  }
}

function updateActive(
  state: ChatState,
  event: Extract<ChatEvent, { type: 'textDelta' | 'refusalDelta' }>,
  refusal: boolean,
): ChatState {
  const sameTurn = state.active?.runId === event.runId
    && state.active.turn === event.turn;
  const active = sameTurn && state.active
    ? state.active
    : {
      id: assistantId(event.sessionId, event.runId, event.turn),
      runId: event.runId,
      turn: event.turn,
      text: '',
      refusal: false,
    };
  return {
    ...state,
    activity: null,
    active: {
      ...active,
      text: active.text + event.delta,
      refusal: active.refusal || refusal,
    },
  };
}

function finishText(
  state: ChatState,
  event: Extract<ChatEvent, { type: 'textDone' }>,
): ChatState {
  const sameTurn = state.active?.runId === event.runId
    && state.active.turn === event.turn;
  const active = sameTurn ? state.active : null;
  const refusal = Boolean(active?.refusal)
    || (event.parts?.some(part => part.type === 'refusal') ?? false);
  const content = event.text || active?.text || '';
  const completed = content
    ? [...state.completed, {
      id: active?.id
        ?? assistantId(event.sessionId, event.runId, event.turn),
      type: 'assistant' as const,
      content,
      refusal,
    }]
    : state.completed;
  return {
    completed,
    active: sameTurn ? null : state.active,
    activity: null,
  };
}

function finishRun(
  state: ChatState,
  event: Extract<ChatEvent, { type: 'done' }>,
): ChatState {
  const sameRun = state.active?.runId === event.runId;
  const active = sameRun ? state.active : null;
  const entries = updateUserStatus(
    state.completed,
    event.sessionId,
    event.runId,
    userStatus(event.result.stopReason),
  );
  const completed = active?.text
    ? [...entries, {
      id: active.id,
      type: 'assistant' as const,
      content: active.text,
      refusal: active.refusal,
    }]
    : entries;
  const notice = resultNotice(
    event.result,
    event.sessionId,
    event.runId,
  );
  return {
    completed: notice ? [...completed, notice] : completed,
    active: sameRun ? null : state.active,
    activity: null,
  };
}

function resultNotice(
  result: AgentResult,
  sessionId: number,
  runId: number,
): ChatEntry | null {
  const id = `notice:${sessionId}:${runId}:done`;
  if (result.stopReason === 'error') {
    return {
      id,
      type: 'notice',
      level: 'error',
      message: errorMessage(result.error, 'Conversation failed.'),
    };
  }
  if (result.stopReason === 'stalled') {
    return {
      id,
      type: 'notice',
      level: 'warning',
      message: 'Stopped after repeated tool calls without new information.',
    };
  }
  if (result.stopReason === 'cancelled') {
    return {
      id,
      type: 'notice',
      level: 'warning',
      message: 'Conversation cancelled.',
    };
  }
  return null;
}

const MAX_ERROR_LENGTH = 16 * 1024;

function previewToolOutput(output: string): string | undefined {
  const text = errorText(output) ?? output.trim();
  if (!text) {
    return undefined;
  }
  if (text.length <= MAX_ERROR_LENGTH) {
    return text;
  }
  return `${text.slice(0, MAX_ERROR_LENGTH)}\n[Error truncated]`;
}

function errorText(output: string): string | undefined {
  try {
    const value: unknown = JSON.parse(output);
    if (
      typeof value === 'object'
      && value !== null
      && 'error' in value
      && typeof value.error === 'string'
    ) {
      return formatError(value.error);
    }
  } catch {
    return;
  }
  return;
}

function formatError(value: string): string {
  const text = value.trim();
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null) {
      return JSON.stringify(parsed, null, 2);
    }
  } catch {
    return text;
  }
  return text;
}

function assistantId(
  sessionId: number,
  runId: number,
  turn: number,
): string {
  return `assistant:${sessionId}:${runId}:${turn}`;
}

function userId(sessionId: number, runId: number): string {
  return `user:${sessionId}:${runId}`;
}

function updateUserStatus(
  entries: readonly ChatEntry[],
  sessionId: number,
  runId: number,
  status: UserMessageStatus,
): ChatEntry[] {
  const id = userId(sessionId, runId);
  return entries.map(entry => (
    entry.type === 'user' && entry.id === id
      ? { ...entry, status }
      : entry
  ));
}

function userStatus(
  stopReason: AgentResult['stopReason'],
): UserMessageStatus {
  if (stopReason === 'completed') {
    return 'completed';
  }
  if (stopReason === 'error') {
    return 'failed';
  }
  return 'stopped';
}

function appendItem(state: ChatState, item: ChatEntry): ChatState {
  return {
    ...state,
    completed: [...state.completed, item],
  };
}
