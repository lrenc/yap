import { createReadStream } from 'node:fs';
import { MAX_OUTPUT_BYTES } from '@/tools/internal/limits.ts';
import type { OutputSpool } from './outputSpool.ts';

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

export function renderOutput(result: CommandResult): string {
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

export function outputSize(result: CommandResult): number {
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
): AsyncIterable<string> {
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

export function limitOutput(value: string, notice?: string): string {
  if (!notice) {
    return truncateUtf8(value, MAX_OUTPUT_BYTES);
  }
  const suffix = `\n\n[${notice}]`;
  const suffixBytes = Buffer.byteLength(suffix, 'utf8');
  if (suffixBytes >= MAX_OUTPUT_BYTES) {
    return truncateUtf8(suffix.trimStart(), MAX_OUTPUT_BYTES);
  }
  return truncateUtf8(value, MAX_OUTPUT_BYTES - suffixBytes) + suffix;
}

export function appendBounded(value: string, chunk: string): string {
  const remaining = MAX_OUTPUT_BYTES - Buffer.byteLength(value, 'utf8');
  if (remaining <= 0) {
    return value;
  }
  const chunkBytes = Buffer.byteLength(chunk, 'utf8');
  return chunkBytes <= remaining
    ? value + chunk
    : value + truncateUtf8(chunk, remaining);
}

function renderHeader(result: CommandResult): string {
  return result.exitCode === null
    ? `[terminated by ${result.signal ?? 'signal'}]`
    : `[exit code: ${result.exitCode}]`;
}

async function* readSpool(
  path: string,
  signal: AbortSignal,
): AsyncIterable<string> {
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

function truncateUtf8(value: string, limit: number): string {
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length <= limit) {
    return value;
  }
  let end = limit;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) {
    end -= 1;
  }
  return bytes.subarray(0, end).toString('utf8');
}
