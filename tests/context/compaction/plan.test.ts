import { describe, expect, test } from 'bun:test';
import { planCompaction } from '@/context/compaction/plan.ts';
import { estimateEntries } from '@/context/usage/estimates.ts';
import type { HistoryEntry } from '@/run/types.ts';

const source = {
  providerId: 'test',
  api: 'responses',
  modelId: 'test',
} as const;

function user(content: string): HistoryEntry {
  return { type: 'user', content };
}

function response(
  id: string,
  text?: string,
  callId?: string,
): HistoryEntry {
  return {
    type: 'response',
    source,
    output: callId === undefined
      ? [{
        type: 'message',
        id,
        role: 'assistant',
        content: [{ type: 'output_text', text: text ?? '' }],
      }]
      : [{
        type: 'function_call',
        id: `${id}_item`,
        call_id: callId,
        name: 'read',
        arguments: '{}',
      }],
  };
}

function allocate(
  history: HistoryEntry[],
  start: number,
  min: number,
): { keepMin: number; keepTarget: number } {
  const keepMin = Math.max(
    min,
    estimateEntries(history.slice(start), source),
  );
  return {
    keepMin: keepMin - 1,
    keepTarget: keepMin,
  };
}

describe('compaction plan', () => {
  test('prefers a user turn closest to the target', () => {
    const history: HistoryEntry[] = [
      user('old'),
      response('old-response', 'a'.repeat(1_200)),
      user('recent'),
      response('recent-response', 'b'.repeat(600)),
      user('current'),
    ];
    const bounds = allocate(history, 2, 0);
    const plan = planCompaction({
      history,
      userStarts: [0, 2, 4],
      contextStart: 0,
      turnStart: 4,
      target: source,
      keepMin: bounds.keepMin,
      keepTarget: bounds.keepTarget,
      keepLimit: 10_000,
    });

    expect(plan.keepFrom).toBe(2);
  });

  test('falls back to a complete tool cycle', () => {
    const history: HistoryEntry[] = [
      user('old'),
      response('tool-response', undefined, 'call-1'),
      {
        type: 'tool',
        call: {
          type: 'function_call',
          call_id: 'call-1',
          name: 'read',
          arguments: '{}',
        },
        output: 'result'.repeat(100),
      },
      user('current'),
    ];
    const bounds = allocate(history, 1, 0);
    const plan = planCompaction({
      history,
      userStarts: [0, 3],
      contextStart: 0,
      turnStart: 3,
      target: source,
      keepMin: bounds.keepMin,
      keepTarget: bounds.keepTarget,
      keepLimit: 10_000,
    });

    expect(plan.keepFrom).toBe(1);
  });

  test('replaces a tool candidate with a later user candidate', () => {
    const history: HistoryEntry[] = [
      user('old'),
      response('old-response', 'a'.repeat(200)),
      user('recent'),
      response('tool-response', undefined, 'call-1'),
      {
        type: 'tool',
        call: {
          type: 'function_call',
          call_id: 'call-1',
          name: 'read',
          arguments: '{}',
        },
        output: 'result'.repeat(100),
      },
      user('current'),
    ];
    const toolTokens = estimateEntries(history.slice(3), source);
    const userTokens = estimateEntries(history.slice(2), source);
    const plan = planCompaction({
      history,
      userStarts: [0, 2, 5],
      contextStart: 0,
      turnStart: 5,
      target: source,
      keepMin: toolTokens,
      keepTarget: userTokens,
      keepLimit: 10_000,
    });

    expect(plan.keepFrom).toBe(2);
  });

  test('cuts between tool cycles in an active turn', () => {
    const history: HistoryEntry[] = [
      user('current'),
      response('tool-response-1', undefined, 'call-1'),
      {
        type: 'tool',
        call: {
          type: 'function_call',
          call_id: 'call-1',
          name: 'read',
          arguments: '{}',
        },
        output: 'a'.repeat(400),
      },
      response('tool-response-2', undefined, 'call-2'),
      {
        type: 'tool',
        call: {
          type: 'function_call',
          call_id: 'call-2',
          name: 'read',
          arguments: '{}',
        },
        output: 'b'.repeat(50),
      },
    ];
    const bounds = allocate(history, 3, 0);
    const plan = planCompaction({
      history,
      userStarts: [0],
      contextStart: 0,
      turnStart: 0,
      target: source,
      keepMin: bounds.keepMin,
      keepTarget: bounds.keepTarget,
      keepLimit: 10_000,
    });

    expect(plan.keepFrom).toBe(3);
    expect(plan.isSplitTurn).toBe(true);
    expect(plan.prefix).toEqual([]);
    expect(plan.turnPrefix).toContainEqual(expect.objectContaining({
      type: 'function_call',
      call_id: 'call-1',
    }));
    expect(plan.turnPrefix).not.toContainEqual(expect.objectContaining({
      call_id: 'call-2',
    }));
  });

  test('separates completed history from the current turn prefix', () => {
    const history: HistoryEntry[] = [
      user('old'),
      response('old-response', 'a'.repeat(500)),
      user('current'),
      response('tool-response-1', undefined, 'call-1'),
      {
        type: 'tool',
        call: {
          type: 'function_call',
          call_id: 'call-1',
          name: 'read',
          arguments: '{}',
        },
        output: 'b'.repeat(200),
      },
      response('tool-response-2', undefined, 'call-2'),
      {
        type: 'tool',
        call: {
          type: 'function_call',
          call_id: 'call-2',
          name: 'read',
          arguments: '{}',
        },
        output: 'c'.repeat(20),
      },
    ];
    const bounds = allocate(history, 3, 0);
    const plan = planCompaction({
      history,
      userStarts: [0, 2],
      contextStart: 0,
      turnStart: 2,
      target: source,
      keepMin: bounds.keepMin,
      keepTarget: bounds.keepTarget,
      keepLimit: 10_000,
    });

    expect(plan.keepFrom).toBe(3);
    expect(plan.isSplitTurn).toBe(true);
    expect(plan.prefix).toContainEqual(expect.objectContaining({
      role: 'user',
      content: 'old',
    }));
    expect(plan.turnPrefix).toContainEqual(expect.objectContaining({
      role: 'user',
      content: 'current',
    }));
  });

  test('keeps every call and output in a multi-call cycle', () => {
    const history: HistoryEntry[] = [
      user('old'),
      {
        type: 'response',
        source,
        output: [{
          type: 'function_call',
          id: 'call-a-item',
          call_id: 'call-a',
          name: 'read',
          arguments: '{}',
        }, {
          type: 'function_call',
          id: 'call-b-item',
          call_id: 'call-b',
          name: 'read',
          arguments: '{}',
        }],
      },
      {
        type: 'tool',
        call: {
          type: 'function_call',
          call_id: 'call-a',
          name: 'read',
          arguments: '{}',
        },
        output: 'a'.repeat(200),
      },
      {
        type: 'tool',
        call: {
          type: 'function_call',
          call_id: 'call-b',
          name: 'read',
          arguments: '{}',
        },
        output: 'b'.repeat(200),
      },
      user('current'),
    ];
    const bounds = allocate(history, 1, 0);
    const plan = planCompaction({
      history,
      userStarts: [0, 4],
      contextStart: 0,
      turnStart: 4,
      target: source,
      keepMin: bounds.keepMin,
      keepTarget: bounds.keepTarget,
      keepLimit: 10_000,
    });
    const retained = history.slice(plan.keepFrom);

    expect(plan.keepFrom).toBe(1);
    expect(retained.filter(entry => entry.type === 'tool'))
      .toHaveLength(2);
    expect(retained[0]).toMatchObject({
      type: 'response',
      output: [
        { call_id: 'call-a' },
        { call_id: 'call-b' },
      ],
    });
  });

  test('falls back below the range when no later boundary exists', () => {
    const history: HistoryEntry[] = [
      user('old'),
      response('old-response', 'a'.repeat(500)),
      user('current'),
    ];
    const plan = planCompaction({
      history,
      userStarts: [0, 2],
      contextStart: 0,
      turnStart: 2,
      target: source,
      keepMin: 100,
      keepTarget: 200,
      keepLimit: 10_000,
    });

    expect(plan.keepFrom).toBe(2);
  });

  test('chooses the closest safe boundary above the range', () => {
    const history: HistoryEntry[] = [
      user('old'),
      response('tool-response', undefined, 'call-1'),
      {
        type: 'tool',
        call: {
          type: 'function_call',
          call_id: 'call-1',
          name: 'read',
          arguments: '{}',
        },
        output: 'result'.repeat(100),
      },
      user('current'),
    ];

    const plan = planCompaction({
      history,
      userStarts: [0, 3],
      contextStart: 0,
      turnStart: 3,
      target: source,
      keepMin: 20,
      keepTarget: 50,
      keepLimit: 10_000,
    });

    expect(plan.keepFrom).toBe(1);
  });

  test('chooses the closest feasible boundary below the target', () => {
    const history: HistoryEntry[] = [
      user('old'),
      response('old-response', 'a'.repeat(300)),
      user('middle'),
      response('recent-response', 'b'.repeat(300)),
      user('current'),
    ];
    const plan = planCompaction({
      history,
      userStarts: [0, 2, 4],
      contextStart: 0,
      turnStart: 4,
      target: source,
      keepMin: 300,
      keepTarget: 500,
      keepLimit: 10_000,
    });

    expect(plan.keepFrom).toBe(2);
  });

  test('does not retain an incomplete tool cycle', () => {
    const history: HistoryEntry[] = [
      user('old'),
      response('tool-response', undefined, 'missing'),
      user('current'),
    ];

    const plan = planCompaction({
      history,
      userStarts: [0, 2],
      contextStart: 0,
      turnStart: 2,
      target: source,
      keepMin: 1,
      keepTarget: 2,
      keepLimit: 10_000,
    });

    expect(plan.keepFrom).toBe(2);
    expect(plan.prefix).toContainEqual(expect.objectContaining({
      type: 'function_call',
      call_id: 'missing',
    }));
  });
});
