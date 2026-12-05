import { describe, expect, test } from 'bun:test';
import type { AppEvent } from '@/app/types.ts';
import { models } from '@/model/models.ts';
import {
  INITIAL_APP_STATE,
  reduceAppEvent,
} from '@/cli/state/app.ts';

function apply(events: readonly AppEvent[]) {
  return events.reduce(reduceAppEvent, INITIAL_APP_STATE);
}

describe('app state projection', () => {
  test('projects settings, panels, and the input queue', () => {
    const state = apply([
      {
        type: 'settings',
        state: {
          model: models[0]!,
          reasoningEffort: 'high',
          customReasoningEffort: false,
          prompt: null,
          disabledTools: [],
          apiKeyStatuses: {},
        },
      },
      { type: 'panel', panel: { type: 'config' } },
      {
        type: 'inputQueue',
        pending: 1,
        blocked: null,
        messages: [{ id: 1, content: 'hello' }],
      },
      { type: 'ready' },
    ]);

    expect(state).toMatchObject({
      ready: true,
      panel: { type: 'config' },
      pending: 1,
      queuedMessages: [{ id: 1, content: 'hello' }],
    });
    expect(state.settings?.model.id).toBe(models[0]?.id);
  });

  test('moves accepted input into chat and keeps feedback one-way', () => {
    const state = apply([
      {
        type: 'inputQueue',
        pending: 1,
        blocked: null,
        messages: [{ id: 1, content: 'hello' }],
      },
      {
        type: 'userMessage',
        queueId: 1,
        content: 'hello',
        runId: 1,
        sessionId: 1,
      },
      {
        type: 'textDelta',
        turn: 1,
        delta: 'reply',
        runId: 1,
        sessionId: 1,
      },
      {
        type: 'done',
        result: {
          stopReason: 'completed',
          response: null,
          turns: 1,
        },
        runId: 1,
        sessionId: 1,
      },
      { type: 'notice', level: 'warning', message: 'warning' },
      { type: 'notice', level: 'error', message: 'error' },
      { type: 'initialized' },
    ]);

    expect(state.queuedMessages).toEqual([]);
    expect(state.chat.completed).toMatchObject([
      {
        type: 'user',
        content: 'hello',
        status: 'completed',
      },
      {
        type: 'assistant',
        content: 'reply',
      },
    ]);
    expect(state.feedback).toEqual([{
      id: 1,
      level: 'warning',
      message: 'warning',
    }]);
  });

  test('sets and clears the persistent tool warning', () => {
    const shown = apply([{
      type: 'toolWarning',
      message: 'missing dependency',
    }]);
    expect(shown.toolWarning).toBe('missing dependency');

    expect(reduceAppEvent(shown, {
      type: 'toolWarning',
      message: null,
    }).toolWarning).toBeNull();
  });

  test('tracks the current tool approval request', () => {
    const shown = apply([{
      type: 'approval',
      request: {
        id: 3,
        title: 'Run this command?',
        detail: 'npm test',
      },
    }]);
    expect(shown.approval).toEqual({
      id: 3,
      title: 'Run this command?',
      detail: 'npm test',
    });

    expect(reduceAppEvent(shown, {
      type: 'approval',
      request: null,
    }).approval).toBeNull();
  });

  test('tracks context usage and resets session statistics', () => {
    const used = apply([
      {
        type: 'contextUsage',
        tokens: 25_000,
        runId: 1,
        sessionId: 1,
      },
      {
        type: 'compactionStart',
        startedAt: 100,
        runId: 1,
        sessionId: 1,
      },
      {
        type: 'compactionEnd',
        status: 'completed',
        runId: 1,
        sessionId: 1,
      },
    ]);

    expect(used.context).toEqual({
      tokens: 25_000,
      compactions: 1,
    });

    const reset = reduceAppEvent(used, {
      type: 'sessionBoundary',
      sessionId: 1,
    });
    expect(reset.context).toEqual({
      tokens: 0,
      compactions: 0,
    });
  });
});
