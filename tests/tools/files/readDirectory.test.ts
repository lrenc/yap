import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test';
import {
  access,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readDirectoryTool } from '@/tools/files/readDirectory.ts';
import { readFileTool } from '@/tools/files/readFile.ts';
import { searchContentTool } from '@/tools/files/searchContent.ts';
import { ToolResultStore } from '@/tools/results/store.ts';
import type { ToolResult } from '@/tools/types.ts';

function output(result: string | ToolResult): string {
  return typeof result === 'string' ? result : result.output;
}

const testWithRipgrep = Bun.which('rg') ? test : test.skip;

describe('readDirectoryTool', () => {
  let root = '';

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yap-read-directory-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('lists dotfiles, files, and directories alphabetically', async () => {
    await writeFile(join(root, 'b.txt'), '');
    await writeFile(join(root, 'a.txt'), '');
    await writeFile(join(root, '.hidden'), '');
    await mkdir(join(root, 'folder'));
    const tool = readDirectoryTool(root);

    const result = await tool.execute({
      path: '.',
      limit: null,
    }, new AbortController().signal);

    expect(output(result).split('\n')).toEqual([
      '.hidden',
      'a.txt',
      'b.txt',
      'folder/',
    ]);
    expect((result as ToolResult).details).toEqual({ entries: 4 });
  });

  test('sorts names case-insensitively', async () => {
    await writeFile(join(root, 'B.txt'), '');
    await writeFile(join(root, 'a.txt'), '');
    await writeFile(join(root, 'C.txt'), '');
    const tool = readDirectoryTool(root);

    const result = await tool.execute({
      path: '.',
      limit: null,
    }, new AbortController().signal);

    expect(output(result).split('\n')).toEqual([
      'a.txt',
      'B.txt',
      'C.txt',
    ]);
  });

  test('reports when entries exceed the limit', async () => {
    await writeFile(join(root, 'a.txt'), '');
    await writeFile(join(root, 'b.txt'), '');
    await writeFile(join(root, 'c.txt'), '');
    const tool = readDirectoryTool(root);

    expect(output(await tool.execute({
      path: '.',
      limit: 2,
    }, new AbortController().signal))).toBe(
      'a.txt\nb.txt\n\n[2 entries limit reached. Use limit=4 for more]',
    );
  });

  test('does not report truncation when the limit is exact', async () => {
    await writeFile(join(root, 'a.txt'), '');
    await writeFile(join(root, 'b.txt'), '');
    const tool = readDirectoryTool(root);

    expect(output(await tool.execute({
      path: '.',
      limit: 2,
    }, new AbortController().signal))).toBe('a.txt\nb.txt');
  });

  test('reports an empty directory', async () => {
    const tool = readDirectoryTool(root);

    expect(output(await tool.execute({
      path: '.',
      limit: null,
    }, new AbortController().signal))).toBe('(empty directory)');
  });

  test('treats null and its string representation as the workspace root', async () => {
    await writeFile(join(root, 'file.txt'), '');
    const tool = readDirectoryTool(root);

    for (const path of [null, 'null']) {
      expect(output(await tool.execute({
        path,
        limit: null,
      }, new AbortController().signal))).toBe('file.txt');
    }
  });

  test('describes non-recursive output and parameter defaults', () => {
    const tool = readDirectoryTool(root);

    expect(tool.description).toContain('does not read file contents');
    expect(tool.description).toContain('Does not recurse.');
    expect(tool.parameters).toMatchObject({
      properties: {
        path: {
          description: expect.stringContaining('supports ~'),
        },
        limit: {
          description: expect.stringContaining('Pass null for 100'),
        },
      },
    });
    expect(tool.display?.target?.({ path: '/workspace' })).toBe('/workspace');
    expect(tool.display?.facts?.({
      args: {},
      details: { entries: 3 },
      output: '',
    })).toEqual(['3 entries']);
  });

  test('rejects a request for more than 100 entries', async () => {
    const tool = readDirectoryTool(root);

    await expect(tool.execute({
      path: '.',
      limit: 101,
    }, new AbortController().signal)).rejects.toThrow();
  });

  test('applies the shared 16 KiB result limit', async () => {
    const nameLength = 240;
    for (let index = 0; index < 80; index += 1) {
      const prefix = String(index).padStart(3, '0');
      await writeFile(
        join(root, `${prefix}-${'x'.repeat(nameLength - prefix.length)}`),
        '',
      );
    }
    const tool = readDirectoryTool(root);

    const result = output(await tool.execute({
      path: '.',
      limit: null,
    }, new AbortController().signal));

    expect(result).toContain('[16 KiB limit reached]');
    expect(result.length).toBeLessThan(80 * nameLength);
  });

  test('saves the complete listing when entries exceed the limit', async () => {
    for (let index = 0; index < 101; index += 1) {
      await writeFile(
        join(root, `item-${String(index).padStart(3, '0')}.txt`),
        '',
      );
    }
    const results = new ToolResultStore(join(root, '.results'));
    const tool = readDirectoryTool(root, results);

    const result = await tool.execute({
      path: '.',
      limit: null,
    }, new AbortController().signal) as ToolResult;
    const details = result.details as {
      result: { path: string };
    };
    const full = await results.read(details.result.path);
    const read = await readFileTool(root).execute({
      path: details.result.path,
      offset: null,
      limit: null,
    }, new AbortController().signal) as ToolResult;
    expect(result.output).toContain(
      '100 entries limit reached. Refine the path',
    );
    expect(result.output).toContain(
      `Full result saved to ${details.result.path}`,
    );
    expect(result.output).toContain(
      'Search that path with literal=true to find omitted entries',
    );
    expect(full?.trimEnd().split('\n')).toHaveLength(101);
    if (full === undefined) {
      throw new Error('Expected a saved directory listing');
    }
    expect(read.output).toBe(full);
    expect(full).toContain('item-100.txt');
    expect(full).not.toContain('.results');
    await results.cleanup();
  });

  testWithRipgrep(
    'guides the model to search a saved listing for omitted entries',
    async () => {
      for (let index = 0; index < 101; index += 1) {
        await writeFile(
          join(root, `item-${String(index).padStart(3, '0')}.txt`),
          '',
        );
      }
      const results = new ToolResultStore(join(root, '.results'));
      const tool = readDirectoryTool(root, results);

      const result = await tool.execute({
        path: '.',
        limit: null,
      }, new AbortController().signal) as ToolResult;
      const details = result.details as {
        result: { path: string };
      };
      const searched = await searchContentTool(root).execute({
        path: details.result.path,
        pattern: 'item-100.txt',
        glob: null,
        ignoreCase: null,
        literal: true,
        context: null,
        limit: null,
      }, new AbortController().signal);

      expect(output(searched)).toBe(
        `${details.result.path}:101: item-100.txt`,
      );
      await results.cleanup();
    },
  );

  test('saves the complete listing when the byte limit is reached', async () => {
    const nameLength = 240;
    for (let index = 0; index < 80; index += 1) {
      const prefix = String(index).padStart(3, '0');
      await writeFile(
        join(root, `${prefix}-${'x'.repeat(nameLength - prefix.length)}`),
        '',
      );
    }
    const results = new ToolResultStore(join(root, '.results'));
    const tool = readDirectoryTool(root, results);

    const result = await tool.execute({
      path: '.',
      limit: null,
    }, new AbortController().signal) as ToolResult;
    const details = result.details as {
      result: { path: string };
    };
    const full = await results.read(details.result.path);

    expect(result.output).toContain('16 KiB limit reached');
    expect(full?.trimEnd().split('\n')).toHaveLength(80);
    await results.cleanup();
  });

  test('cancels result saving through the tool signal', async () => {
    for (let index = 0; index < 101; index += 1) {
      await writeFile(
        join(root, `cancel-${String(index).padStart(3, '0')}.txt`),
        '',
      );
    }
    const controller = new AbortController();
    class AbortingStore extends ToolResultStore {
      override save(
        options: Parameters<ToolResultStore['save']>[0],
      ) {
        controller.abort();
        return super.save(options);
      }
    }
    const results = new AbortingStore(join(root, '.results'));
    const tool = readDirectoryTool(root, results);

    await expect(tool.execute({
      path: '.',
      limit: null,
    }, controller.signal)).rejects.toThrow();
    expect(await access(join(root, '.results')).then(
      () => true,
      () => false,
    )).toBe(false);
    await results.cleanup();
  });

  test.skipIf(process.platform === 'win32')(
    'marks symbolic links to directories with a trailing slash',
    async () => {
      const target = join(root, 'target');
      await mkdir(target);
      await symlink(target, join(root, 'linked'));
      const tool = readDirectoryTool(root);

      expect(output(await tool.execute({
        path: '.',
        limit: null,
      }, new AbortController().signal))).toBe('linked/\ntarget/');
    },
  );
});
