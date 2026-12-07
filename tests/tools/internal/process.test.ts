import { describe, expect, test } from 'bun:test';
import { createProcessStopper } from '@/tools/internal/process.ts';

describe('createProcessStopper', () => {
  test('stops once, then force kills after the grace period', async () => {
    const signals: NodeJS.Signals[] = [];
    const stopper = createProcessStopper({
      kill: signal => signals.push(signal),
      graceMs: 5,
    });

    stopper.stop();
    stopper.stop();
    expect(signals).toEqual(['SIGTERM']);

    await new Promise(resolve => setTimeout(resolve, 20));
    expect(signals).toEqual(['SIGTERM', 'SIGKILL']);
    stopper.dispose();
  });

  test('does not signal when the process already exited', async () => {
    const signals: NodeJS.Signals[] = [];
    const stopper = createProcessStopper({
      kill: signal => signals.push(signal),
      shouldSignal: () => false,
      graceMs: 5,
    });

    stopper.stop();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(signals).toEqual([]);
    stopper.dispose();
  });

  test('dispose cancels the pending force kill', async () => {
    const signals: NodeJS.Signals[] = [];
    const stopper = createProcessStopper({
      kill: signal => signals.push(signal),
      graceMs: 5,
    });

    stopper.stop();
    stopper.dispose();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(signals).toEqual(['SIGTERM']);
  });
});
