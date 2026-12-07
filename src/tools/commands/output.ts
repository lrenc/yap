import { createReadStream } from 'node:fs';
import type { OutputSpool } from './spool.ts';

export interface CommandResult {
  stdout: string;
  stderr: string;
  stdoutBytes: number;
  stderrBytes: number;
  durationMs: number;
  spool: OutputSpool | null;
  spoolFailure?: unknown;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  dispose(): Promise<void>;
}

export interface OutputCapture {
  bytes: number;
  bufferedBytes: number;
  preview: string;
  buffered: string;
}

export function renderOutput(result: CommandResult) {
  const sections = [
    renderHeader(result),
  ];
  if (result.stdoutBytes > 0) {
    sections.push(result.stdout);
  }
  if (result.stderrBytes > 0) {
    sections.push(`[stderr]\n${result.stderr}`);
  }
  if (result.stdoutBytes === 0 && result.stderrBytes === 0) {
    sections.push('(no output)');
  }
  return sections.join('\n');
}

export function outputSize(result: CommandResult) {
  let size = Buffer.byteLength(renderHeader(result), 'utf8');
  if (result.stdoutBytes > 0) {
    size += 1 + result.stdoutBytes;
  }
  if (result.stderrBytes > 0) {
    size += 1 + Buffer.byteLength('[stderr]\n', 'utf8')
      + result.stderrBytes;
  }
  if (result.stdoutBytes === 0 && result.stderrBytes === 0) {
    size += 1 + Buffer.byteLength('(no output)', 'utf8');
  }
  return size;
}

export function renderOutputChunks(
  result: CommandResult,
  signal: AbortSignal,
) {
  const spool = result.spool;
  if (!spool) {
    throw new Error('Command output spool is unavailable');
  }
  return (async function* renderChunks() {
    yield renderHeader(result);
    if (result.stdoutBytes > 0) {
      yield '\n';
      yield* readSpool(spool.stdoutPath, signal);
    }
    if (result.stderrBytes > 0) {
      yield '\n[stderr]\n';
      yield* readSpool(spool.stderrPath, signal);
    }
    if (result.stdoutBytes === 0 && result.stderrBytes === 0) {
      yield '\n(no output)';
    }
  })();
}

function renderHeader(result: CommandResult) {
  return result.exitCode === null
    ? `[terminated by ${result.signal ?? 'signal'}]`
    : `[exit code: ${result.exitCode}]`;
}

async function* readSpool(
  path: string,
  signal: AbortSignal,
) {
  const stream = createReadStream(path, {
    encoding: 'utf8',
    signal,
  });
  try {
    for await (const chunk of stream) {
      signal.throwIfAborted();
      if (typeof chunk === 'string') {
        yield chunk;
      }
    }
  } finally {
    stream.destroy();
  }
}
