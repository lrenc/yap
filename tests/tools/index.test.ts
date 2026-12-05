import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTools } from '@/tools/index.ts';
import { ToolResultStore } from '@/tools/results/store.ts';

describe('createTools', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = undefined;
    }
  });

  test('creates the default tools rooted at the workspace', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-tools-'));
    await fs.writeFile(join(root, 'entry.txt'), 'content', 'utf8');
    const results = new ToolResultStore(join(root, '.results'));
    const tools = createTools({
      directory: root,
      results,
    });
    const readFile = tools.find(tool => tool.name === 'read_file');
    const writeFile = tools.find(tool => tool.name === 'write_file');
    const editFile = tools.find(tool => tool.name === 'edit_file');

    expect(tools.map(tool => tool.name)).toEqual([
      'read_file',
      'write_file',
      'edit_file',
      'read_directory',
      'search_content',
      'run_command',
    ]);
    for (const tool of tools) {
      for (const other of tools) {
        if (other !== tool) {
          expect(tool.description).not.toContain(other.name);
        }
      }
    }
    expect(await readFile?.execute({
      path: 'entry.txt',
      offset: null,
      limit: null,
    }, new AbortController().signal)).toMatchObject({
      output: 'content',
    });
    expect(await writeFile?.execute({
      path: 'created.txt',
      content: 'created',
    }, new AbortController().signal)).toMatchObject({
      output: 'Created created.txt: 1 line.',
    });
    expect(await editFile?.execute({
      path: 'entry.txt',
      old_text: 'content',
      new_text: 'updated',
    }, new AbortController().signal)).toMatchObject({
      output: 'Edited entry.txt: 1 replacement (line 1).',
    });
    expect(await fs.readFile(join(root, 'entry.txt'), 'utf8')).toBe(
      'updated',
    );
    expect(await fs.readFile(join(root, 'created.txt'), 'utf8')).toBe(
      'created',
    );
    await results.cleanup();
  });

  test.skipIf(!Bun.which('rg'))(
    'does not spill oversized search results',
    async () => {
      root = await fs.mkdtemp(join(tmpdir(), 'yap-tools-search-'));
      const line = `needle ${'x'.repeat(400)}`;
      await fs.writeFile(
        join(root, 'wide.txt'),
        Array.from({ length: 100 }, () => line).join('\n'),
        'utf8',
      );
      const results = new ToolResultStore(join(root, '.results'));
      const search = createTools({
        directory: root,
        results,
      }).find(tool => tool.name === 'search_content');

      const result = await search?.execute({
        path: 'wide.txt',
        pattern: 'needle',
        glob: null,
        ignoreCase: null,
        literal: null,
        context: null,
        limit: null,
      }, new AbortController().signal);

      expect(result).toMatchObject({
        details: {
          byteLimitReached: true,
        },
      });
      expect(await fs.access(join(root, '.results')).then(
        () => true,
        () => false,
      )).toBe(false);
      await results.cleanup();
    },
  );
});
