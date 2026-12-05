import { spawn, type ChildProcess } from 'node:child_process';
import { MAX_OUTPUT_BYTES } from '@/tools/internal/limits.ts';
import type { ToolExecutionContext } from '@/tools/types.ts';
import { writeAll } from '@/utils/file.ts';
import {
  appendBounded,
  type CommandResult,
  type OutputCapture,
} from './output.ts';
import { OutputSpool } from './outputSpool.ts';

const KILL_GRACE_MS = 250;
const SPOOL_THRESHOLD_BYTES = MAX_OUTPUT_BYTES - 256;

export function runCommandProcess({
  command,
  cwd,
  signal,
  context,
  spoolDirectory,
}: {
  command: string;
  cwd: string;
  signal: AbortSignal;
  context: ToolExecutionContext;
  spoolDirectory?: string;
}): Promise<CommandResult> {
  signal.throwIfAborted();
  const shell = shellCommand(command);
  const startedAt = performance.now();
  context.onDurationStart?.();
  const child = spawn(shell.executable, shell.args, {
    cwd,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const stdout = child.stdout;
  const stderr = child.stderr;
  if (!stdout || !stderr) {
    context.onDurationEnd?.(elapsed(startedAt));
    terminateProcess(child, 'SIGKILL');
    throw new Error('Cannot capture command output');
  }

  return new Promise((resolve, reject) => {
    const stdoutCapture = capture();
    const stderrCapture = capture();
    const pending = new Set<Promise<void>>();
    let spool: OutputSpool | null = null;
    let spoolAttempted = false;
    let spoolFailure: unknown;
    let activation: Promise<void> | undefined;
    let failure: { error: unknown } | undefined;
    let stopping = false;
    let killTimer: NodeJS.Timeout | undefined;

    const stopChild = (): void => {
      if (stopping) {
        return;
      }
      stopping = true;
      terminateProcess(child, 'SIGTERM');
      killTimer = setTimeout(() => {
        terminateProcess(child, 'SIGKILL');
      }, KILL_GRACE_MS);
      killTimer.unref();
    };
    const fail = (error: unknown): void => {
      failure ??= { error };
      stopChild();
    };
    const onAbort = (): void => stopChild();

    const activateSpool = async (): Promise<void> => {
      const bufferedStdout = stdoutCapture.buffered;
      const bufferedStderr = stderrCapture.buffered;
      stdoutCapture.buffered = '';
      stdoutCapture.bufferedBytes = 0;
      stderrCapture.buffered = '';
      stderrCapture.bufferedBytes = 0;
      let created: OutputSpool;
      try {
        created = await OutputSpool.create(signal, spoolDirectory);
      } catch (error) {
        spoolFailure = error;
        return;
      }
      try {
        await Promise.all([
          writeAll(created.stdout, bufferedStdout),
          writeAll(created.stderr, bufferedStderr),
        ]);
        spool = created;
      } catch (error) {
        await created.dispose();
        fail(error);
      }
    };
    const ensureSpool = (): Promise<void> => {
      if (activation) {
        return activation;
      }
      if (spoolAttempted) {
        return Promise.resolve();
      }
      spoolAttempted = true;
      const task = activateSpool();
      activation = task;
      void task.finally(() => {
        if (activation === task) {
          activation = undefined;
        }
      });
      return task;
    };
    const append = async (
      file: 'stdout' | 'stderr',
      chunk: string,
      capture: OutputCapture,
    ): Promise<void> => {
      if (failure || signal.aborted) {
        return;
      }
      const bytes = Buffer.byteLength(chunk, 'utf8');
      capture.bytes += bytes;
      capture.preview = appendBounded(capture.preview, chunk);

      if (activation) {
        await activation;
      }
      if (failure || signal.aborted) {
        return;
      }
      if (spool) {
        await writeAll(file === 'stdout' ? spool.stdout : spool.stderr, chunk);
        return;
      }

      if (spoolAttempted) {
        return;
      }
      capture.buffered += chunk;
      capture.bufferedBytes += bytes;
      if (
        !spoolAttempted
        && stdoutCapture.bufferedBytes + stderrCapture.bufferedBytes
          > SPOOL_THRESHOLD_BYTES
      ) {
        await ensureSpool();
      }
    };
    const captureChunk = (
      stream: typeof stdout,
      file: 'stdout' | 'stderr',
      target: OutputCapture,
      chunk: string,
    ): void => {
      stream.pause();
      const task = append(file, chunk, target).then(
        () => {
          pending.delete(task);
          if (!failure && !signal.aborted) {
            stream.resume();
          }
        },
        error => {
          pending.delete(task);
          fail(error);
        },
      );
      pending.add(task);
    };

    signal.addEventListener('abort', onAbort, { once: true });
    stdout.setEncoding('utf8');
    stderr.setEncoding('utf8');
    stdout.on('data', (chunk: string) => {
      captureChunk(stdout, 'stdout', stdoutCapture, chunk);
    });
    stderr.on('data', (chunk: string) => {
      captureChunk(stderr, 'stderr', stderrCapture, chunk);
    });
    stdout.once('error', fail);
    stderr.once('error', fail);
    child.once('error', fail);
    child.once('close', (exitCode, closeSignal) => {
      const durationMs = elapsed(startedAt);
      context.onDurationEnd?.(durationMs);
      signal.removeEventListener('abort', onAbort);
      if (killTimer !== undefined) {
        clearTimeout(killTimer);
      }
      void (async () => {
        await Promise.allSettled([...pending]);
        await spool?.close();
        if (failure) {
          throw failure.error;
        }
        if (signal.aborted) {
          throw signal.reason;
        }
        resolve({
          stdout: stdoutCapture.preview,
          stderr: stderrCapture.preview,
          stdoutBytes: stdoutCapture.bytes,
          stderrBytes: stderrCapture.bytes,
          durationMs,
          spool,
          ...(spoolFailure === undefined ? {} : { spoolFailure }),
          exitCode,
          signal: closeSignal,
          dispose: () => spool?.dispose() ?? Promise.resolve(),
        });
      })().catch(async error => {
        await spool?.dispose();
        reject(error);
      });
    });
    if (signal.aborted) {
      onAbort();
    }
  });
}

function capture(): OutputCapture {
  return {
    bytes: 0,
    bufferedBytes: 0,
    preview: '',
    buffered: '',
  };
}

function shellCommand(command: string): {
  executable: string;
  args: string[];
} {
  if (process.platform === 'win32') {
    return {
      executable: process.env.ComSpec ?? 'cmd.exe',
      args: ['/d', '/s', '/c', command],
    };
  }
  return {
    executable: '/bin/sh',
    args: ['-c', command],
  };
}

function terminateProcess(
  child: ChildProcess,
  signal: NodeJS.Signals,
): void {
  if (child.pid === undefined) {
    return;
  }
  if (process.platform === 'win32') {
    child.kill(signal);
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    }).once('error', () => {});
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    child.kill(signal);
  }
}

function elapsed(startedAt: number): number {
  return Math.max(0, Math.round(performance.now() - startedAt));
}
