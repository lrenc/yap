import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { finished } from 'node:stream/promises';
import { z } from 'zod';
import { defineTool } from '@/tools/define.ts';
import { pathResolver, pathSchema } from '@/tools/internal/path.ts';
import { TextPage } from '@/tools/internal/textPage.ts';
import { MAX_OUTPUT_BYTES } from '@/tools/internal/limits.ts';
import type { Tool } from '@/tools/types.ts';

const MAX_READ_LINES = 300;

function stringArg(args: unknown, key: string): string | undefined {
  if (
    typeof args !== 'object'
    || args === null
    || !(key in args)
  ) {
    return;
  }
  const value = (args as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : undefined;
}

function numberDetail(details: unknown, key: string): number | undefined {
  if (
    typeof details !== 'object'
    || details === null
    || !(key in details)
  ) {
    return;
  }
  const value = (details as Record<string, unknown>)[key];
  return typeof value === 'number' ? value : undefined;
}

async function readPage(path: string, { start, limit, signal }: {
  start: number;
  limit: number;
  signal: AbortSignal;
}) {
  const page = new TextPage({ start, limit });
  const stream = createReadStream(path, {
    encoding: 'utf8',
    highWaterMark: 64 * 1024,
    signal,
  });
  const closed = finished(stream, { cleanup: true });
  void closed.catch(() => {});
  try {
    for await (const chunk of stream) {
      signal.throwIfAborted();
      page.append(chunk);
    }
    await closed;
    return page.finish();
  } finally {
    stream.destroy();
    await closed.catch(() => {});
  }
}

/**
 * 创建按行分页读取 UTF-8 文本文件的工具
 */
export function readFileTool(directory = process.cwd()): Tool {
  const resolvePath = pathResolver(directory);

  return defineTool({
    name: 'read_file',
    description:
      `Read a UTF-8 text file by lines when the path is known. Use this to inspect a known file or continue reading from the returned offset; do not use it to locate matching text by pattern. Returns at most ${MAX_READ_LINES} lines or ${MAX_OUTPUT_BYTES / 1024} KiB, whichever comes first.`,
    parameters: pathSchema.extend({
      path: pathSchema.shape.path.describe(
        'File path, relative to the workspace or absolute; supports ~.',
      ),
      offset: z.number().int().min(1).nullable().describe(
        '1-based line to start from. Pass null to start at line 1.',
      ),
      limit: z.number().int().min(1).max(MAX_READ_LINES).nullable().describe(
        `Maximum lines to return, from 1 to ${MAX_READ_LINES}. Pass null for ${MAX_READ_LINES}.`,
      ),
    }),
    display: {
      target(args) {
        return stringArg(args, 'path');
      },
      facts({ details }) {
        const start = numberDetail(details, 'offset');
        const end = numberDetail(details, 'endLine');
        const total = numberDetail(details, 'totalLines');
        if (
          start === undefined
          || end === undefined
          || total === undefined
        ) {
          return [];
        }
        if (total === 0) {
          return ['empty'];
        }
        if (start === 1 && end === total) {
          const unit = total === 1 ? 'line' : 'lines';
          return [`${total} ${unit}`];
        }
        return [`lines ${start}-${end} of ${total}`];
      },
    },
    async execute({ path, offset, limit }, signal) {
      const target = resolvePath(path);
      const stats = await stat(target);
      signal.throwIfAborted();
      if (!stats.isFile()) {
        throw new Error('Path must be a file');
      }
      const start = (offset ?? 1) - 1;
      const page = await readPage(target, {
        start,
        limit: limit ?? MAX_READ_LINES,
        signal,
      });
      signal.throwIfAborted();
      if (
        start >= page.totalLines
        && !(start === 0 && page.totalLines === 0)
      ) {
        const unit = page.totalLines === 1 ? 'line' : 'lines';
        throw new Error(
          `Offset ${start + 1} is beyond end of file (${page.totalLines}) ${unit}`,
        );
      }
      const end = start + page.lineCount;
      const output = end < page.totalLines
        ? `${page.content}\n[Showing lines ${start + 1}-${end} of ${page.totalLines}. Use offset=${end + 1} to continue.]`
        : page.content;
      return {
        output,
        details: {
          offset: start + 1,
          endLine: end,
          lineCount: page.lineCount,
          totalLines: page.totalLines,
        },
      };
    },
  });
}
