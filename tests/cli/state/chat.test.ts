import { describe, expect, test } from 'bun:test';
import { applyChatEvent, INITIAL_CHAT_STATE } from '@/cli/state/chat.ts';
import type { ChatEvent } from '@/cli/state/chat.ts';

function apply(events: readonly ChatEvent[]) {
  return events.reduce(applyChatEvent, INITIAL_CHAT_STATE);
}

describe('chat state', () => {
  test('merges deltas and finalizes assistant text once', () => {
    const state = apply([
      {
        type: 'userMessage',
        content: 'hello',
        runId: 1,
        sessionId: 1,
      },
      {
        type: 'turnStart',
        turn: 1,
        modelId: 'test-model',
        startedAt: 100,
        runId: 1,
        sessionId: 1,
      },
      {
        type: 'textDelta',
        turn: 1,
        delta: 'hel',
        runId: 1,
        sessionId: 1,
      },
      {
        type: 'textDelta',
        turn: 1,
        delta: 'lo',
        runId: 1,
        sessionId: 1,
      },
      {
        type: 'textDone',
        turn: 1,
        text: 'hello',
        runId: 1,
        sessionId: 1,
      },
    ]);

    expect(state.active).toBeNull();
    expect(state.activity).toBeNull();
    expect(state.completed).toMatchObject([
      { type: 'user', content: 'hello', status: 'running' },
      {
        id: 'assistant:1:1:1',
        type: 'assistant',
        content: 'hello',
        refusal: false,
      },
    ]);
  });

  test('uses final text when it differs from streamed deltas', () => {
    const state = apply([
      {
        type: 'textDelta',
        turn: 1,
        delta: 'first\nsec',
        runId: 2,
        sessionId: 3,
      },
      {
        type: 'textDone',
        turn: 1,
        text: 'first\nsecond\nthird',
        runId: 2,
        sessionId: 3,
      },
    ]);

    expect(state.completed).toEqual([{
      id: 'assistant:3:2:1',
      type: 'assistant',
      content: 'first\nsecond\nthird',
      refusal: false,
    }]);
  });

  test('combines refusal and text deltas into one refusal message', () => {
    let state = apply([{
      type: 'textDelta',
      turn: 1,
      delta: 'first\r\n',
      runId: 1,
      sessionId: 1,
    }]);
    state = applyChatEvent(state, {
      type: 'refusalDelta',
      turn: 1,
      delta: 'refused',
      runId: 1,
      sessionId: 1,
    });

    expect(state.active).toMatchObject({
      text: 'first\r\nrefused',
      refusal: true,
    });

    state = applyChatEvent(state, {
      type: 'textDone',
      turn: 1,
      text: 'first\r\nrefused',
      parts: [{ type: 'refusal', refusal: 'refused' }],
      runId: 1,
      sessionId: 1,
    });
    expect(state.completed[0]).toMatchObject({
      type: 'assistant',
      content: 'first\r\nrefused',
      refusal: true,
    });
  });

  test('updates each user message from its own run result', () => {
    const state = apply([
      {
        type: 'userMessage',
        content: 'first',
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
      {
        type: 'userMessage',
        content: 'second',
        runId: 2,
        sessionId: 1,
      },
      {
        type: 'done',
        result: {
          stopReason: 'error',
          response: null,
          turns: 0,
          error: new Error('failed'),
        },
        runId: 2,
        sessionId: 1,
      },
    ]);

    expect(state.completed.filter(item => item.type === 'user'))
      .toMatchObject([
        { id: 'user:1:1', status: 'completed' },
        { id: 'user:1:2', status: 'failed' },
      ]);
  });

  test('maps cancelled and stalled results to stopped messages', () => {
    for (const stopReason of ['cancelled', 'interrupted', 'stalled'] as const) {
      const state = apply([
        {
          type: 'userMessage',
          content: stopReason,
          runId: 1,
          sessionId: 1,
        },
        {
          type: 'done',
          result: {
            stopReason,
            response: null,
            turns: 0,
          },
          runId: 1,
          sessionId: 1,
        },
      ]);
      expect(state.completed[0]).toMatchObject({ status: 'stopped' });
    }
  });

  test('tracks tool activity and retains failed output', () => {
    const call = {
      type: 'function_call' as const,
      call_id: 'call_1',
      name: 'read_file',
      arguments: '{}',
    };
    const started = apply([{
      type: 'toolStart',
      call,
      startedAt: 100,
      info: {
        target: 'README.md',
        args: [{ key: 'offset', value: '1' }],
        facts: [],
        bytes: 0,
      },
      runId: 1,
      sessionId: 1,
    }]);

    expect(started.activity).toEqual({
      type: 'tool',
      name: 'read_file',
      callId: 'call_1',
      target: 'README.md',
      args: [{ key: 'offset', value: '1' }],
      startedAt: 100,
    });

    const ended = applyChatEvent(started, {
      type: 'toolEnd',
      call,
      status: 'error',
      output: 'failed\nto read the file',
      durationMs: 12,
      info: {
        target: 'README.md',
        args: [{ key: 'offset', value: '1' }],
        facts: ['lines 1-5 of 10'],
        bytes: 22,
      },
      runId: 1,
      sessionId: 1,
    });
    expect(ended).toMatchObject({
      activity: null,
      completed: [{
        id: 'tool:1:1:call_1',
        type: 'tool',
        name: 'read_file',
        status: 'error',
        view: {
          target: 'README.md',
          args: [{ key: 'offset', value: '1' }],
          facts: ['lines 1-5 of 10'],
          bytes: 22,
          durationMs: 12,
          preview: 'failed\nto read the file',
        },
      }],
    });
  });

  test('restarts tool timing after an approval completes', () => {
    const call = {
      type: 'function_call' as const,
      call_id: 'command_1',
      name: 'run_command',
      arguments: '{"command":"npm test"}',
    };
    const waiting = apply([{
      type: 'toolStart',
      call,
      startedAt: 100,
      info: {
        target: 'npm test',
        args: [],
        facts: [],
        bytes: 0,
        hideDuration: true,
      },
      runId: 1,
      sessionId: 1,
    }]);

    expect(waiting.activity).toMatchObject({
      type: 'tool',
      callId: 'command_1',
      startedAt: 100,
      hideDuration: true,
    });

    const running = applyChatEvent(waiting, {
      type: 'toolDurationStart',
      call,
      startedAt: 900,
      runId: 1,
      sessionId: 1,
    });
    expect(running.activity).toEqual({
      type: 'tool',
      name: 'run_command',
      callId: 'command_1',
      target: 'npm test',
      args: [],
      startedAt: 900,
      hideDuration: false,
    });

    const finished = applyChatEvent(running, {
      type: 'toolDurationEnd',
      call,
      durationMs: 37,
      runId: 1,
      sessionId: 1,
    });
    expect(finished.activity).toMatchObject({
      type: 'tool',
      callId: 'command_1',
      startedAt: 900,
      durationMs: 37,
    });
  });

  test('keeps successful tool metrics without a result preview', () => {
    const call = {
      type: 'function_call' as const,
      call_id: 'call_2',
      name: 'read_file',
      arguments: '{"path":"README.md"}',
    };
    const state = apply([{
      type: 'toolEnd',
      call,
      status: 'completed',
      output: 'file contents',
      durationMs: 8,
      info: {
        target: 'README.md',
        args: [],
        facts: ['lines 1-1 of 1'],
        bytes: 13,
        diff: {
          lines: [
            { kind: 'removed', oldLine: 1, text: 'before' },
            { kind: 'added', newLine: 1, text: 'after' },
          ],
          truncated: false,
        },
      },
      runId: 1,
      sessionId: 1,
    }]);

    expect(state.completed[0]).toMatchObject({
      type: 'tool',
      status: 'completed',
      view: {
        facts: ['lines 1-1 of 1'],
        bytes: 13,
        durationMs: 8,
        diff: {
          lines: [
            { kind: 'removed', oldLine: 1, text: 'before' },
            { kind: 'added', newLine: 1, text: 'after' },
          ],
          truncated: false,
        },
      },
    });
    expect(
      (state.completed[0] as Extract<
        (typeof state.completed)[number],
        { type: 'tool' }
      >).view.preview,
    ).toBeUndefined();
  });

  test('formats complete nested JSON errors', () => {
    const issue = JSON.stringify([{
      expected: 'number',
      code: 'invalid_type',
      path: ['offset'],
      message: 'Invalid input: expected number, received undefined',
    }]);
    const state = apply([{
      type: 'toolEnd',
      call: {
        type: 'function_call',
        call_id: 'call_3',
        name: 'read_file',
        arguments: '{}',
      },
      status: 'error',
      output: JSON.stringify({ error: issue }),
      info: {
        args: [],
        facts: [],
        bytes: 26,
      },
      runId: 1,
      sessionId: 1,
    }]);

    const entry = state.completed[0];
    expect(entry?.type).toBe('tool');
    if (entry?.type !== 'tool') {
      return;
    }
    expect(entry.view.preview).toContain('"expected": "number"');
    expect(entry.view.preview).toContain(
      '"message": "Invalid input: expected number, received undefined"',
    );
    expect(entry.view.preview).toContain('\n');
  });

  test('tracks context compaction activity', () => {
    const started = apply([{
      type: 'compactionStart',
      startedAt: 100,
      runId: 1,
      sessionId: 1,
    }]);

    expect(started.activity).toEqual({
      type: 'compacting',
      startedAt: 100,
    });

    const ended = applyChatEvent(started, {
      type: 'compactionEnd',
      status: 'completed',
      runId: 1,
      sessionId: 1,
    });
    expect(ended.activity).toBeNull();
  });

  test('keeps partial assistant text and reports run errors', () => {
    const state = apply([
      {
        type: 'textDelta',
        turn: 1,
        delta: 'partial',
        runId: 2,
        sessionId: 1,
      },
      {
        type: 'done',
        result: {
          stopReason: 'error',
          response: null,
          turns: 1,
          error: new Error('provider failed'),
        },
        runId: 2,
        sessionId: 1,
      },
    ]);

    expect(state.completed).toEqual([
      {
        id: 'assistant:1:2:1',
        type: 'assistant',
        content: 'partial',
        refusal: false,
      },
      {
        id: 'notice:1:2:done',
        type: 'notice',
        level: 'error',
        message: 'provider failed',
      },
    ]);
  });

  test('clears transcript and active state at session boundaries', () => {
    const cleared = apply([
      {
        type: 'userMessage',
        content: 'old conversation',
        runId: 1,
        sessionId: 1,
      },
      {
        type: 'textDone',
        turn: 1,
        text: 'old reply',
        runId: 1,
        sessionId: 1,
      },
      {
        type: 'textDelta',
        turn: 1,
        delta: 'unfinished',
        runId: 2,
        sessionId: 1,
      },
      {
        type: 'sessionBoundary',
        sessionId: 1,
      },
    ]);
    expect(cleared).toEqual(INITIAL_CHAT_STATE);
  });
});
