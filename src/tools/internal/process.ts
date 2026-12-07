export const PROCESS_KILL_GRACE_MS = 250;

interface ProcessStopperOptions {
  kill(signal: NodeJS.Signals): void;
  shouldSignal?(): boolean;
  graceMs?: number;
}

/**
 * 先请求进程退出，超时后再强制结束
 */
export function createProcessStopper({
  kill,
  shouldSignal = () => true,
  graceMs = PROCESS_KILL_GRACE_MS,
}: ProcessStopperOptions) {
  let stopping = false;
  let killTimer: NodeJS.Timeout | undefined;

  const stop = () => {
    if (stopping) {
      return;
    }
    stopping = true;
    if (!shouldSignal()) {
      return;
    }
    kill('SIGTERM');
    killTimer = setTimeout(() => {
      killTimer = undefined;
      if (shouldSignal()) {
        kill('SIGKILL');
      }
    }, graceMs);
    killTimer.unref();
  };

  const dispose = () => {
    if (killTimer) {
      clearTimeout(killTimer);
      killTimer = undefined;
    }
  };

  return {
    stop,
    dispose,
  };
}
