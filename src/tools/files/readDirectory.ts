import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { defineTool } from '@/tools/define.ts';
import { pathResolver, pathSchema } from '@/tools/internal/path.ts';
import { MAX_OUTPUT_BYTES } from '@/tools/internal/limits.ts';
import { truncateLines } from '@/tools/internal/truncate.ts';
import type { ToolResultStore } from '@/tools/results/store.ts';
import type { Tool } from '@/tools/types.ts';

const MAX_ENTRIES = 100;
const nameCollator = new Intl.Collator(undefined, {
  sensitivity: 'accent',
});

function workspaceRoot(path: string | null): string {
  if (path === null || path.trim().toLowerCase() === 'null') {
    return '.';
  }
  return path;
}

/**
 * 创建列出单个目录内容的工具
 */
export function readDirectoryTool(
  directory = process.cwd(),
  results?: ToolResultStore,
): Tool {
  const resolvePath = pathResolver(directory);

  return defineTool({
    name: 'read_directory',
    description:
      `List the direct entries of one directory, sorted alphabetically. Use this to inspect file and directory names; it does not read file contents. Does not recurse. Includes dotfiles, and directory names end with "/". Returns at most ${MAX_ENTRIES} entries or ${MAX_OUTPUT_BYTES / 1024} KiB.`,
    parameters: pathSchema.extend({
      path: pathSchema.shape.path.nullable().describe(
        'Directory path, relative to the workspace or absolute; supports ~. Pass null for the workspace root.',
      ),
      limit: z.number().int().min(1).max(MAX_ENTRIES).nullable().describe(
        `Maximum entries to return, from 1 to ${MAX_ENTRIES}. Pass null for ${MAX_ENTRIES}.`,
      ),
    }),
    async execute({ path, limit }, signal) {
      const target = resolvePath(workspaceRoot(path));
      const entries = await readdir(target, {
        withFileTypes: true,
      });
      signal.throwIfAborted();
      entries.sort((a, b) => nameCollator.compare(a.name, b.name));
      const lines: string[] = [];
      const maxEntries = limit ?? MAX_ENTRIES;
      for (const entry of entries) {
        signal.throwIfAborted();
        let isDirectory = entry.isDirectory();
        if (entry.isSymbolicLink()) {
          try {
            isDirectory = (await stat(join(target, entry.name))).isDirectory();
          } catch {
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
      const limitReached = lines.length > maxEntries;
      const artifact = limitReached || page.byteLimitReached
        ? await results?.save({
          tool: 'read_directory',
          content: lines.join(''),
          signal,
        })
        : undefined;
      signal.throwIfAborted();
      const notices: string[] = [];
      if (limitReached) {
        notices.push(maxEntries < MAX_ENTRIES
          ? `${maxEntries} entries limit reached. Use limit=${Math.min(maxEntries * 2, MAX_ENTRIES)} for more`
          : `${maxEntries} entries limit reached. Refine the path to list fewer entries`);
      }
      if (page.byteLimitReached) {
        notices.push(`${MAX_OUTPUT_BYTES / 1024} KiB limit reached`);
      }
      if (artifact) {
        notices.push(
          `Full result saved to ${artifact.path}. `
          + `Search that path with literal=true `
          + 'to find omitted entries',
        );
      }
      const content = page.content.slice(0, -1);
      const output = notices.length > 0
        ? `${content}\n\n[${notices.join('. ')}]`
        : content;
      return {
        output,
        details: {
          entries: lines.length,
          ...(artifact === undefined ? {} : { result: artifact }),
        },
      };
    },
    display: {
      target(args) {
        if (typeof args !== 'object' || args === null) {
          return;
        }
        const path = 'path' in args ? args.path : undefined;
        if (path === null || path === 'null') {
          return '.';
        }
        return typeof path === 'string' ? path : undefined;
      },
      facts({ details }) {
        if (
          typeof details !== 'object'
          || details === null
          || !('entries' in details)
          || typeof details.entries !== 'number'
        ) {
          return [];
        }
        const unit = details.entries === 1 ? 'entry' : 'entries';
        return [
          `${details.entries} ${unit}`,
          ...('result' in details ? ['result saved'] : []),
        ];
      },
    },
  });
}
