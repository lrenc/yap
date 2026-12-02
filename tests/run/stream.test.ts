import { describe, expect, test } from 'bun:test';
import { RunStream } from '@/run/stream.ts';

describe('RunStream', () => {
  test('coalesces adjacent text deltas from the same turn', async () => {
    const stream = new RunStream(() => {});
    stream.emit({ type: 'textDelta', turn: 1, delta: 'hel' });
    stream.emit({ type: 'textDelta', turn: 1, delta: 'lo' });
    stream.emit({
      type: 'turnStart',
      turn: 2,
      modelId: 'test',
      startedAt: 100,
    });
    stream.emit({ type: 'textDelta', turn: 2, delta: 'next' });

    expect(await stream.next()).toEqual({
      done: false,
      value: { type: 'textDelta', turn: 1, delta: 'hello' },
    });
    expect(await stream.next()).toEqual({
      done: false,
      value: {
        type: 'turnStart',
        turn: 2,
        modelId: 'test',
        startedAt: 100,
      },
    });
    expect(await stream.next()).toEqual({
      done: false,
      value: { type: 'textDelta', turn: 2, delta: 'next' },
    });
  });

  test('wakes pending readers when the stream closes', async () => {
    const stream = new RunStream(() => {});
    const pending = stream.next();

    stream.close();

    expect(await pending).toEqual({ done: true, value: undefined });
    expect(await stream.next()).toEqual({ done: true, value: undefined });
  });

  test('cancels and discards buffered events when iteration stops', async () => {
    let cancellations = 0;
    const stream = new RunStream(() => {
      cancellations += 1;
    });
    stream.emit({
      type: 'turnStart',
      turn: 1,
      modelId: 'test',
      startedAt: 100,
    });

    expect(await stream.return()).toEqual({
      done: true,
      value: undefined,
    });

    expect(cancellations).toBe(1);
    expect(await stream.next()).toEqual({ done: true, value: undefined });
  });
});
