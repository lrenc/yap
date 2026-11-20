import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { defineTool } from '../define.ts';
import { pathResolver, pathSchema } from '../internal/path.ts';
import {
  MAX_OUTPUT_BYTES,
  truncateLines,
} from '../internal/truncate.ts';
import type { AgentTool } from '../types.ts';

const MAX_ENTRIES = 100;
const nameCollator = new Intl.Collator(undefined, {
  sensitivity: 'accent',
});

export function readDirectoryTool(directory = process.cwd()): AgentTool {
  const resolvePath = pathResolver(directory);

  return defineTool({
    name: 'read_directory',
    description:
      `List entries in one directory, sorted alphabetically. Includes dotfiles; directory names end with "/". Does not recurse. Returns at most ${MAX_ENTRIES} entries or ${MAX_OUTPUT_BYTES / 1024} KiB.`,
    parameters: pathSchema.extend({
      path: pathSchema.shape.path.nullable()
        .describe(
          'Directory path, relative to the workspace or absolute; supports ~. Pass null for the workspace root.',
        ),

      limit: z.number().int().min(1).max(MAX_ENTRIES).nullable()
        .describe(
          `Maximum entries to return, from 1 to ${MAX_ENTRIES}. Pass null for ${MAX_ENTRIES}.`,
        ),
    }),
    async execute({ path, limit }, signal) {
      const target = resolvePath(path ?? '.');
      const entries = await readdir(target, {
        withFileTypes: true,
      });
      signal.throwIfAborted();
      entries.sort((a, b) => nameCollator.compare(a.name, b.name));
      const lines: string[] = [];
      const maxEntries = limit ?? MAX_ENTRIES;
      let limitReached = false;
      for (const entry of entries) {
        signal.throwIfAborted();
        if (lines.length >= maxEntries) {
          limitReached = true;
          break;
        }
        let isDirectory = entry.isDirectory();
        if (entry.isSymbolicLink()) {
          try {
            isDirectory = (await stat(join(target, entry.name))).isDirectory();
          } catch (error) {
            continue;
          }
        }
        lines.push(`${entry.name}${isDirectory ? '/' : ''}\n`);
      }
      signal.throwIfAborted();
      if (lines.length === 0) {
        return '(empty directory)';
      }
      const page = truncateLines(lines, {
        limit: maxEntries,
      });
      const notices: string[] = [];
      if (limitReached) {
        notices.push(maxEntries < MAX_ENTRIES
          ? `${maxEntries} entries limit reached. Use limit=${Math.min(maxEntries * 2, MAX_ENTRIES)} for more`
          : `${maxEntries} entries limit reached. Refine the path to list fewer entries`);
      }
      if (page.byteLimitReached) {
        notices.push(`${MAX_OUTPUT_BYTES / 1024} KiB limit reached`);
      }
      const content = page.content.slice(0, -1);
      return (
        notices.length > 0
          ? `${content}\n\n[${notices.join('. ')}]`
          : content
      );
    },
  });
}
