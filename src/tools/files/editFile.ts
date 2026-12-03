import { constants } from 'node:fs';
import {
  access,
  readFile,
  realpath,
  stat,
} from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { z } from 'zod';
import { writeTextAtom } from '@/utils/file.ts';
import { defineTool } from '@/tools/define.ts';
import {
  buildEditDiff,
  lineBreakCount,
  lineNumberAt,
} from '@/tools/internal/diff.ts';
import { pathResolver, pathSchema } from '@/tools/internal/path.ts';
import type { Tool, ToolDiff } from '@/tools/types.ts';

const MAX_EDIT_BYTES = 1024 * 1024;
const MAX_EDIT_TEXT_CHARS = 64 * 1024;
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

async function resolveWorkspaceFile(
  directory: string,
  path: string,
): Promise<string> {
  const resolvePath = pathResolver(directory);
  const root = await realpath(resolvePath('.'));
  const target = await realpath(resolvePath(path));
  if (!isInside(root, target)) {
    throw new Error('edit_file can only modify files inside the workspace');
  }
  if (isGitMetadata(root, target)) {
    throw new Error('edit_file cannot modify Git metadata');
  }
  return target;
}

function isInside(root: string, target: string): boolean {
  const path = relative(root, target);
  return path === ''
    || (
      !isAbsolute(path)
      && path !== '..'
      && !path.startsWith(`..${sep}`)
    );
}

function isGitMetadata(root: string, target: string): boolean {
  return relative(root, target)
    .split(sep)
    .some(part => part.toLowerCase() === '.git');
}

function decodeText(buffer: Buffer, path: string): string {
  try {
    decoder.decode(buffer);
  } catch {
    throw new Error(`Cannot edit ${path}: file is not valid UTF-8 text`);
  }
  const text = buffer.toString('utf8');
  if (text.includes('\0')) {
    throw new Error(`Cannot edit ${path}: file contains binary data`);
  }
  return text;
}

function findMatches(text: string, search: string): number[] {
  const matches: number[] = [];
  let offset = 0;
  while (offset <= text.length - search.length) {
    const index = text.indexOf(search, offset);
    if (index === -1) {
      break;
    }
    matches.push(index);
    offset = index + search.length;
  }
  return matches;
}

function replaceMatches(
  text: string,
  matches: readonly number[],
  oldText: string,
  newText: string,
): string {
  let output = '';
  let offset = 0;
  for (const index of matches) {
    output += text.slice(offset, index);
    output += newText;
    offset = index + oldText.length;
  }
  return output + text.slice(offset);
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

/**
 * 创建在工作区内按精确文本替换内容的工具
 */
export function editFileTool(directory = process.cwd()): Tool {
  return defineTool({
    name: 'edit_file',
    description:
      `Edit an existing UTF-8 text file inside the workspace by replacing exact text. old_text must match exactly once unless replace_all is true. Surrounding content and line endings are preserved. Files must be at most ${MAX_EDIT_BYTES / 1024 / 1024} MiB.`,
    parameters: pathSchema.extend({
      path: pathSchema.shape.path.describe(
        'Existing file path inside the workspace; relative or absolute paths and ~ are supported.',
      ),
      old_text: z.string().min(1).max(MAX_EDIT_TEXT_CHARS).describe(
        'Exact UTF-8 text to find. It must be unique unless replace_all is true.',
      ),
      new_text: z.string().max(MAX_EDIT_TEXT_CHARS).describe(
        'Replacement text. Use an empty string to delete the match.',
      ),
      replace_all: z.boolean().nullable().describe(
        'Replace every exact match. Pass null for false.',
      ),
    }),
    defaults: {
      replace_all: null,
    },
    display: {
      hideArgs: ['old_text', 'new_text', 'replace_all'],
      target(args) {
        return stringArg(args, 'path');
      },
      diff({ details }) {
        return detailDiff(details);
      },
      facts({ details }) {
        const replacements = numberDetail(details, 'replacements');
        const firstLine = numberDetail(details, 'firstLine');
        const lastLine = numberDetail(details, 'lastLine');
        if (
          replacements === undefined
          || firstLine === undefined
          || lastLine === undefined
        ) {
          return [];
        }
        const unit = replacements === 1 ? 'replacement' : 'replacements';
        const location = firstLine === lastLine
          ? `line ${firstLine}`
          : `lines ${firstLine}-${lastLine}`;
        const facts = [`${replacements} ${unit}`, location];
        const addedLines = numberDetail(details, 'addedLines');
        const removedLines = numberDetail(details, 'removedLines');
        if (addedLines !== undefined && removedLines !== undefined) {
          facts.push(`+${addedLines} -${removedLines}`);
        }
        return facts;
      },
    },
    async execute({
      path,
      old_text,
      new_text,
      replace_all,
    }, signal) {
      signal.throwIfAborted();
      if (old_text === new_text) {
        throw new Error('new_text must differ from old_text');
      }

      const target = await resolveWorkspaceFile(directory, path);
      signal.throwIfAborted();
      const info = await stat(target);
      if (!info.isFile()) {
        throw new Error('Path must be a file');
      }
      if (info.size > MAX_EDIT_BYTES) {
        throw new Error(
          `Cannot edit ${path}: file exceeds ${MAX_EDIT_BYTES / 1024 / 1024} MiB`,
        );
      }
      try {
        await access(target, constants.W_OK);
      } catch {
        throw new Error(`Cannot edit ${path}: file is not writable`);
      }

      const original = await readFile(target);
      signal.throwIfAborted();
      if (original.byteLength > MAX_EDIT_BYTES) {
        throw new Error(
          `Cannot edit ${path}: file exceeds ${MAX_EDIT_BYTES / 1024 / 1024} MiB`,
        );
      }
      const content = decodeText(original, path);
      const matches = findMatches(content, old_text);
      if (matches.length === 0) {
        throw new Error(`old_text was not found in ${path}`);
      }
      if (matches.length > 1 && replace_all !== true) {
        throw new Error(
          `old_text matches ${matches.length} locations in ${path}; `
          + 'set replace_all to true to replace every match',
        );
      }
      const selected = replace_all === true ? matches : matches.slice(0, 1);
      const updated = replaceMatches(content, selected, old_text, new_text);

      const current = await readFile(target);
      signal.throwIfAborted();
      if (!current.equals(original)) {
        throw new Error(`Cannot edit ${path}: file changed while editing`);
      }
      await writeTextAtom(target, updated, info.mode & 0o777);

      const firstMatch = selected[0]!;
      const lastMatch = selected[selected.length - 1]!;
      const firstLine = lineNumberAt(content, firstMatch);
      const lastLine = lineNumberAt(content, lastMatch)
        + lineBreakCount(old_text);
      const unit = selected.length === 1 ? 'replacement' : 'replacements';
      const location = firstLine === lastLine
        ? `line ${firstLine}`
        : `lines ${firstLine}-${lastLine}`;
      const diff = buildEditDiff({
        content,
        matches: selected,
        oldText: old_text,
        newText: new_text,
      });
      return {
        output: `Edited ${path}: ${selected.length} ${unit} (${location}).`,
        details: {
          replacements: selected.length,
          firstLine,
          lastLine,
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
