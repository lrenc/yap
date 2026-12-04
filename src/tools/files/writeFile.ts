import { constants } from 'node:fs';
import {
  access,
  readFile,
} from 'node:fs/promises';
import { z } from 'zod';
import { writeTextAtom } from '@/utils/file.ts';
import { defineTool } from '@/tools/define.ts';
import { buildEditDiff } from '@/tools/internal/diff.ts';
import { pathSchema } from '@/tools/internal/path.ts';
import { resolveWrite } from '@/tools/internal/workspace.ts';
import type { Tool, ToolDiff } from '@/tools/types.ts';

const MAX_WRITE_BYTES = 1024 * 1024;
const NEW_FILE_MODE = 0o666;
const DIRECTORY_MODE = 0o755;
const decoder = new TextDecoder('utf-8', { fatal: true });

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

function detailValue(
  details: unknown,
  key: string,
): number | boolean | undefined {
  if (
    typeof details !== 'object'
    || details === null
    || !(key in details)
  ) {
    return;
  }
  const value = (details as Record<string, unknown>)[key];
  return typeof value === 'number' || typeof value === 'boolean'
    ? value
    : undefined;
}

function detailDiff(details: unknown): ToolDiff | undefined {
  if (
    typeof details !== 'object'
    || details === null
    || !('diff' in details)
  ) {
    return;
  }
  return (details as { diff?: ToolDiff }).diff;
}

function decodeText(buffer: Buffer, path: string): string {
  try {
    decoder.decode(buffer);
  } catch {
    throw new Error(
      `Cannot write ${path}: existing file is not valid UTF-8 text`,
    );
  }
  const text = buffer.toString('utf8');
  if (text.includes('\0')) {
    throw new Error(
      `Cannot write ${path}: existing file contains binary data`,
    );
  }
  return text;
}

function lineCount(text: string): number {
  if (text === '') {
    return 0;
  }
  const breaks = [...text.matchAll(/\r\n|\r|\n/g)].length;
  return /(?:\r\n|\r|\n)$/u.test(text) ? breaks : breaks + 1;
}

function assertFilePath(path: string): void {
  if (
    /[\\/]$/u.test(path)
    || /(?:^|[\\/])\.{1,2}$/u.test(path)
  ) {
    throw new Error(
      `Cannot write ${path}: path must name a file, not a directory`,
    );
  }
}

function errorCode(error: unknown): string | undefined {
  let current = error;
  for (let depth = 0; depth < 4; depth += 1) {
    const code = (current as NodeJS.ErrnoException | undefined)?.code;
    if (code !== undefined) {
      return code;
    }
    current = (current as { cause?: unknown } | undefined)?.cause;
  }
}

/**
 * 创建在工作区内写入完整 UTF-8 文本文件的工具
 */
export function writeFileTool(directory = process.cwd()): Tool {
  return defineTool({
    name: 'write_file',
    description:
      `Create a new UTF-8 text file or replace an existing file's entire contents inside the workspace. Use this when creating a file or intentionally rewriting the whole file; do not use it for partial modifications to existing files. Missing parent directories are created. Directory paths, binary files, and files over ${MAX_WRITE_BYTES / 1024 / 1024} MiB are rejected. Existing files keep their permissions and are replaced atomically.`,
    parameters: pathSchema.extend({
      path: pathSchema.shape.path.describe(
        'File path inside the workspace; relative or absolute paths and ~ are supported.',
      ),
      content: z.string().refine(
        value => Buffer.byteLength(value, 'utf8') <= MAX_WRITE_BYTES,
        { message: `content must be at most ${MAX_WRITE_BYTES} UTF-8 bytes` },
      ).refine(
        value => !value.includes('\0'),
        { message: 'content must not contain binary data' },
      ).describe(
        'Complete UTF-8 file content, including line endings.',
      ),
    }),
    display: {
      hideArgs: ['content'],
      target(args) {
        return stringArg(args, 'path');
      },
      diff({ details }) {
        return detailDiff(details);
      },
      facts({ details }) {
        const created = detailValue(details, 'created');
        const lines = detailValue(details, 'lines');
        const addedLines = detailValue(details, 'addedLines');
        const removedLines = detailValue(details, 'removedLines');
        if (
          typeof created !== 'boolean'
          || typeof lines !== 'number'
        ) {
          return [];
        }
        const facts = [
          created ? 'created' : 'replaced',
          lines === 0 ? 'empty' : `${lines} ${lines === 1 ? 'line' : 'lines'}`,
        ];
        if (
          typeof addedLines === 'number'
          && typeof removedLines === 'number'
        ) {
          facts.push(`+${addedLines} -${removedLines}`);
        }
        return facts;
      },
    },
    async execute({ path, content }, signal) {
      signal.throwIfAborted();
      assertFilePath(path);
      if (Buffer.byteLength(content, 'utf8') > MAX_WRITE_BYTES) {
        throw new Error(
          `Cannot write ${path}: content exceeds ${MAX_WRITE_BYTES / 1024 / 1024} MiB`,
        );
      }
      if (content.includes('\0')) {
        throw new Error(`Cannot write ${path}: content contains binary data`);
      }

      const {
        target,
        info,
      } = await resolveWrite(directory, path, 'write_file');
      signal.throwIfAborted();

      let original = '';
      let originalBuffer: Buffer | undefined;
      let mode = NEW_FILE_MODE;
      if (info !== undefined) {
        if (!info.isFile()) {
          throw new Error('Path must be a file');
        }
        if (info.size > MAX_WRITE_BYTES) {
          throw new Error(
            `Cannot write ${path}: existing file exceeds ${MAX_WRITE_BYTES / 1024 / 1024} MiB`,
          );
        }
        try {
          await access(target, constants.W_OK);
        } catch {
          throw new Error(`Cannot write ${path}: file is not writable`);
        }
        const buffer = await readFile(target);
        signal.throwIfAborted();
        original = decodeText(buffer, path);
        originalBuffer = buffer;
        mode = info.mode & 0o777;
      }

      const diff = buildEditDiff({
        content: original,
        matches: [0],
        oldText: original,
        newText: content,
      });
      const bytes = Buffer.byteLength(content, 'utf8');
      const lines = lineCount(content);
      const created = info === undefined;

      const latest = await resolveWrite(directory, path, 'write_file');
      signal.throwIfAborted();
      if (latest.target !== target) {
        throw new Error(`Cannot write ${path}: path changed while writing`);
      }
      if (created) {
        if (latest.info !== undefined) {
          throw new Error(`Cannot write ${path}: file changed while writing`);
        }
      } else {
        if (
          latest.info === undefined
          || !latest.info.isFile()
        ) {
          throw new Error(`Cannot write ${path}: file changed while writing`);
        }
        if (latest.info.size > MAX_WRITE_BYTES) {
          throw new Error(
            `Cannot write ${path}: existing file exceeds ${MAX_WRITE_BYTES / 1024 / 1024} MiB`,
          );
        }
        const current = await readFile(target);
        signal.throwIfAborted();
        if (
          originalBuffer === undefined
          || !current.equals(originalBuffer)
        ) {
          throw new Error(`Cannot write ${path}: file changed while writing`);
        }
        mode = latest.info.mode & 0o777;
      }

      try {
        await writeTextAtom(target, content, mode, {
          directoryMode: DIRECTORY_MODE,
          exactMode: !created,
          replace: !created,
        });
      } catch (error) {
        if (created && errorCode(error) === 'EEXIST') {
          throw new Error(`Cannot write ${path}: file changed while writing`, {
            cause: error,
          });
        }
        throw error;
      }
      signal.throwIfAborted();

      const unit = lines === 1 ? 'line' : 'lines';
      return {
        output: `${created ? 'Created' : 'Wrote'} ${path}: ${lines} ${unit}.`,
        details: {
          created,
          bytes,
          lines,
          ...(diff.addedLines === undefined
            ? {}
            : { addedLines: diff.addedLines }),
          ...(diff.removedLines === undefined
            ? {}
            : { removedLines: diff.removedLines }),
          diff: {
            lines: diff.lines,
            truncated: diff.truncated,
          },
        },
      };
    },
  });
}
