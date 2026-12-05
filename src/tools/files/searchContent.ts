import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { defineTool } from '@/tools/define.ts';
import { MAX_OUTPUT_BYTES } from '@/tools/internal/limits.ts';
import { pathResolver, pathSchema } from '@/tools/internal/path.ts';
import { stripLineEnding } from '@/tools/internal/textLines.ts';
import type { Tool } from '@/tools/types.ts';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 200;
const MAX_CONTEXT = 10;
const MAX_LINE_CHARS = 500;
const MAX_STDERR_BYTES = 8 * 1024;

interface SearchRun {
  lines: string[];
  matches: number;
  files: number;
  limitReached: boolean;
  byteLimitReached: boolean;
  linesTruncated: boolean;
}

interface RipgrepText {
  text?: string;
  bytes?: string;
}

interface RipgrepEvent {
  type?: string;
  data?: {
    path?: RipgrepText;
    lines?: RipgrepText;
    line_number?: number;
  };
}

function workspaceRoot(path: string | null): string {
  if (path === null || path.trim().toLowerCase() === 'null') {
    return '.';
  }
  return path;
}

function decodeText(value: RipgrepText | undefined): string {
  if (typeof value?.text === 'string') {
    return value.text;
  }
  if (typeof value?.bytes === 'string') {
    return Buffer.from(value.bytes, 'base64').toString('utf8');
  }
  return '';
}

function displayPath(
  path: string,
  directory: boolean,
  requested: string,
): string {
  if (!directory) {
    return requested;
  }
  const normalized = path.replaceAll('\\', '/');
  return normalized.startsWith('./') ? normalized.slice(2) : normalized;
}

function displayLine(value: string): {
  text: string;
  truncated: boolean;
} {
  const text = stripLineEnding(value);
  if (text.length <= MAX_LINE_CHARS) {
    return { text, truncated: false };
  }
  return {
    text: `${text.slice(0, MAX_LINE_CHARS)}...`,
    truncated: true,
  };
}

async function runSearch({
  root,
  target,
  requested,
  directory,
  pattern,
  glob,
  ignoreCase,
  literal,
  context,
  limit,
  signal,
}: {
  root: string;
  target: string;
  requested: string;
  directory: boolean;
  pattern: string;
  glob: string | null;
  ignoreCase: boolean;
  literal: boolean;
  context: number;
  limit: number;
  signal: AbortSignal;
}): Promise<SearchRun> {
  const args = [
    '--no-config',
    '--json',
    '--line-number',
    '--color=never',
    '--hidden',
    '--no-require-git',
  ];
  if (ignoreCase) {
    args.push('--ignore-case');
  }
  if (literal) {
    args.push('--fixed-strings');
  }
  if (glob !== null) {
    args.push('--glob', glob);
  }
  args.push('--glob', '!.git/**');
  if (context > 0) {
    args.push('--context', String(context));
  }
  args.push('--', pattern, target);

  const child = spawn('rg', args, {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const output = child.stdout;
  const errors = child.stderr;
  if (!output || !errors) {
    child.kill();
    throw new Error('Cannot capture ripgrep output');
  }
  const reader = createInterface({
    input: output,
    crlfDelay: Infinity,
  });

  const lines: string[] = [];
  const files = new Set<string>();
  let outputBytes = 0;
  let matchCount = 0;
  let returnedMatches = 0;
  let limitReached = false;
  let byteLimitReached = false;
  let linesTruncated = false;
  let stderr = '';
  let spawnError: Error | undefined;
  let exitCode: number | null | undefined;
  let stopping = false;
  let killTimer: NodeJS.Timeout | undefined;

  const closed = new Promise<void>(resolve => {
    child.once('error', error => {
      spawnError = error;
      reader.close();
      output.destroy();
      errors.destroy();
      resolve();
    });
    child.once('close', code => {
      exitCode = code;
      resolve();
    });
  });
  const stop = () => {
    if (stopping) {
      return;
    }
    stopping = true;
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      killTimer = setTimeout(() => {
        if (child.exitCode === null) {
          child.kill('SIGKILL');
        }
      }, 250);
      killTimer.unref();
    }
  };
  const onAbort = () => stop();
  signal.addEventListener('abort', onAbort, { once: true });
  errors.setEncoding('utf8');
  errors.on('data', (chunk: string) => {
    if (stderr.length < MAX_STDERR_BYTES) {
      stderr += chunk.slice(0, MAX_STDERR_BYTES - stderr.length);
    }
  });

  const append = (line: string): boolean => {
    const size = Buffer.byteLength(line, 'utf8') + (lines.length > 0 ? 1 : 0);
    if (outputBytes + size > MAX_OUTPUT_BYTES) {
      byteLimitReached = true;
      stop();
      return false;
    }
    lines.push(line);
    outputBytes += size;
    return true;
  };

  try {
    for await (const line of reader) {
      signal.throwIfAborted();
      if (!line.trim()) {
        continue;
      }
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof value !== 'object' || value === null) {
        continue;
      }
      const event = value as RipgrepEvent;
      if (event.type !== 'match' && event.type !== 'context') {
        continue;
      }
      const path = decodeText(event.data?.path);
      const lineNumber = event.data?.line_number;
      if (!path || typeof lineNumber !== 'number') {
        continue;
      }
      if (event.type === 'match') {
        matchCount += 1;
        if (matchCount > limit) {
          limitReached = true;
          stop();
          break;
        }
      }
      const content = displayLine(decodeText(event.data?.lines));
      const prefix = displayPath(path, directory, requested);
      const rendered = event.type === 'match'
        ? `${prefix}:${lineNumber}: ${content.text}`
        : `${prefix}-${lineNumber}- ${content.text}`;
      if (!append(rendered)) {
        break;
      }
      linesTruncated ||= content.truncated;
      if (event.type === 'match') {
        returnedMatches += 1;
        files.add(prefix);
      }
    }
    await closed;
    signal.throwIfAborted();
    if (spawnError) {
      throw new Error(
        'Cannot run ripgrep (rg). Install it and ensure it is available on PATH.',
        { cause: spawnError },
      );
    }
    if (
      !limitReached
      && !byteLimitReached
      && exitCode !== 0
      && exitCode !== 1
    ) {
      throw new Error(
        stderr.trim() || `ripgrep exited with code ${String(exitCode)}`,
      );
    }
    return {
      lines,
      matches: returnedMatches,
      files: files.size,
      limitReached,
      byteLimitReached,
      linesTruncated,
    };
  } finally {
    if (killTimer !== undefined) {
      clearTimeout(killTimer);
    }
    signal.removeEventListener('abort', onAbort);
    reader.close();
    if (signal.aborted && child.exitCode === null) {
      child.kill('SIGKILL');
    }
  }
}

/**
 * 创建在文件或目录中检索文本内容的工具
 */
export function searchContentTool(directory = process.cwd()): Tool {
  const resolvePath = pathResolver(directory);

  return defineTool({
    name: 'search_content',
    description:
      `Search file contents by pattern under a file or directory using ripgrep. Use this when the matching path or line is unknown. Does not search file names. Directories are searched recursively, with optional glob filtering, and respect ignore files. Returns at most ${DEFAULT_LIMIT} matching lines, ${MAX_OUTPUT_BYTES / 1024} KiB, or ${MAX_LINE_CHARS} characters per line.`,
    requirements: [{ command: 'rg', name: 'ripgrep' }],
    parameters: pathSchema.extend({
      path: pathSchema.shape.path.nullable().describe(
        'File or directory to search, relative to the workspace or absolute; supports ~. Pass null for the workspace root.',
      ),
      pattern: z.string().min(1).describe(
        'Regular expression or literal text to find.',
      ),
      glob: z.string().min(1).nullable().describe(
        'Glob filter for directory searches, such as "*.ts". Pass null for all files.',
      ),
      ignoreCase: z.boolean().nullable().describe(
        'Match case-insensitively. Pass null for false.',
      ),
      literal: z.boolean().nullable().describe(
        'Treat pattern as literal text instead of a regular expression. Pass null for false.',
      ),
      context: z.number().int().min(0).max(MAX_CONTEXT).nullable().describe(
        `Lines to show before and after each match, from 0 to ${MAX_CONTEXT}. Pass null for 0.`,
      ),
      limit: z.number().int().min(1).max(MAX_LIMIT).nullable().describe(
        `Maximum matching lines to return, from 1 to ${MAX_LIMIT}. Pass null for ${DEFAULT_LIMIT}.`,
      ),
    }),
    defaults: {
      glob: null,
      ignoreCase: null,
      literal: null,
      context: null,
      limit: null,
    },
    display: {
      target(args) {
        if (typeof args !== 'object' || args === null) {
          return;
        }
        const path = 'path' in args ? args.path : undefined;
        const target = path === null || path === 'null'
          ? '.'
          : typeof path === 'string'
            ? path
            : undefined;
        const pattern = 'pattern' in args ? args.pattern : undefined;
        if (typeof pattern !== 'string') {
          return target;
        }
        return `${pattern} in ${target ?? '.'}`;
      },
      facts({ details }) {
        if (
          typeof details !== 'object'
          || details === null
          || !('matches' in details)
          || typeof details.matches !== 'number'
        ) {
          return [];
        }
        const matchUnit = details.matches === 1 ? 'match' : 'matches';
        const facts = [`${details.matches} ${matchUnit}`];
        if ('files' in details && typeof details.files === 'number') {
          const fileUnit = details.files === 1 ? 'file' : 'files';
          facts.push(`${details.files} ${fileUnit}`);
        }
        if ('limitReached' in details && details.limitReached === true) {
          facts.push('limit reached');
        }
        return facts;
      },
    },
    async execute({
      path,
      pattern,
      glob,
      ignoreCase,
      literal,
      context,
      limit,
    }, signal) {
      const requested = workspaceRoot(path);
      const target = resolvePath(requested);
      const info = await stat(target);
      signal.throwIfAborted();
      if (!info.isFile() && !info.isDirectory()) {
        throw new Error('Path must be a file or directory');
      }
      const isDirectory = info.isDirectory();
      if (!isDirectory && glob !== null) {
        throw new Error('glob is only supported when searching a directory');
      }
      const searchRoot = isDirectory ? target : dirname(target);
      const searchedTarget = isDirectory ? '.' : basename(target);
      const result = await runSearch({
        root: searchRoot,
        target: searchedTarget,
        requested,
        directory: isDirectory,
        pattern,
        glob,
        ignoreCase: ignoreCase ?? false,
        literal: literal ?? false,
        context: context ?? 0,
        limit: limit ?? DEFAULT_LIMIT,
        signal,
      });
      signal.throwIfAborted();
      const notices: string[] = [];
      if (result.limitReached) {
        notices.push(
          `${limit ?? DEFAULT_LIMIT} matches limit reached. `
          + 'Increase limit, or narrow path, pattern, or glob',
        );
      }
      if (result.byteLimitReached) {
        notices.push(
          `${MAX_OUTPUT_BYTES / 1024} KiB limit reached. `
          + 'Narrow path, pattern, or glob, or reduce context',
        );
      }
      if (result.linesTruncated) {
        notices.push(
          `Some lines truncated to ${MAX_LINE_CHARS} characters. `
          + 'Inspect the reported line number to view the full line',
        );
      }
      const content = result.lines.length === 0
        ? 'No matches found'
        : result.lines.join('\n');
      return {
        output: notices.length > 0
          ? `${content}\n\n[${notices.join('. ')}]`
          : content,
        details: {
          matches: result.matches,
          files: result.files,
          limitReached: result.limitReached,
          byteLimitReached: result.byteLimitReached,
          linesTruncated: result.linesTruncated,
        },
      };
    },
  });
}
