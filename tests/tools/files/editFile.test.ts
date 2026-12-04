import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { editFileTool } from '@/tools/files/editFile.ts';
import type { ToolResult } from '@/tools/types.ts';

describe('editFileTool', () => {
  let root = '';
  let outside = '';

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yap-edit-file-'));
    outside = await mkdtemp(join(tmpdir(), 'yap-edit-outside-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });

  test('replaces a unique match and preserves CRLF and the final newline', async () => {
    const path = join(root, 'file.txt');
    await writeFile(path, 'one\r\ntwo\r\nthree', 'utf8');
    const tool = editFileTool(root);

    const result = await tool.execute({
      path: 'file.txt',
      old_text: 'two',
      new_text: 'changed',
    }, new AbortController().signal) as ToolResult;

    expect(await readFile(path, 'utf8')).toBe('one\r\nchanged\r\nthree');
    expect(result).toEqual({
      output: 'Edited file.txt: 1 replacement (line 2).',
      details: {
        replacements: 1,
        firstLine: 2,
        lastLine: 2,
        addedLines: 1,
        removedLines: 1,
        diff: {
          lines: [
            {
              kind: 'removed',
              oldLine: 2,
              text: 'two',
            },
            {
              kind: 'added',
              newLine: 2,
              text: 'changed',
            },
          ],
          truncated: false,
        },
      },
    });
  });

  test('replaces every match when replace_all is true', async () => {
    const path = join(root, 'file.txt');
    await writeFile(path, 'alpha beta alpha\nlast alpha', 'utf8');
    const tool = editFileTool(root);

    const result = await tool.execute({
      path: 'file.txt',
      old_text: 'alpha',
      new_text: 'omega',
      replace_all: true,
    }, new AbortController().signal) as ToolResult;

    expect(await readFile(path, 'utf8')).toBe(
      'omega beta omega\nlast omega',
    );
    expect(result.output).toBe(
      'Edited file.txt: 3 replacements (lines 1-2).',
    );
    expect(result.details).toMatchObject({
      replacements: 3,
      firstLine: 1,
      lastLine: 2,
      addedLines: 3,
      removedLines: 3,
    });
  });

  test('requires replace_all for multiple matches', async () => {
    const path = join(root, 'file.txt');
    await writeFile(path, 'same same', 'utf8');
    const tool = editFileTool(root);

    await expect(tool.execute({
      path: 'file.txt',
      old_text: 'same',
      new_text: 'other',
    }, new AbortController().signal)).rejects.toThrow(
      'old_text matches 2 locations in file.txt',
    );
    expect(await readFile(path, 'utf8')).toBe('same same');
  });

  test('supports deleting exact text with an empty replacement', async () => {
    const path = join(root, 'file.txt');
    await writeFile(path, 'prefix\nremove me\nsuffix\n', 'utf8');
    const tool = editFileTool(root);

    await tool.execute({
      path: 'file.txt',
      old_text: 'remove me\n',
      new_text: '',
    }, new AbortController().signal);

    expect(await readFile(path, 'utf8')).toBe('prefix\nsuffix\n');
  });

  test('rejects missing text and no-op edits', async () => {
    const path = join(root, 'file.txt');
    await writeFile(path, 'content', 'utf8');
    const tool = editFileTool(root);

    await expect(tool.execute({
      path: 'file.txt',
      old_text: 'missing',
      new_text: 'replacement',
    }, new AbortController().signal)).rejects.toThrow(
      'old_text was not found in file.txt',
    );
    await expect(tool.execute({
      path: 'file.txt',
      old_text: 'content',
      new_text: 'content',
    }, new AbortController().signal)).rejects.toThrow(
      'new_text must differ from old_text',
    );
  });

  test('rejects binary replacements without changing the file', async () => {
    const path = join(root, 'file.txt');
    await writeFile(path, 'before\nafter\n', 'utf8');
    const tool = editFileTool(root);

    await expect(tool.execute({
      path: 'file.txt',
      old_text: 'before',
      new_text: 'X\0Y',
    }, new AbortController().signal)).rejects.toThrow(
      'new_text must not contain binary data',
    );
    expect(await readFile(path, 'utf8')).toBe('before\nafter\n');
  });

  test('rejects edits whose result exceeds the file size limit', async () => {
    const path = join(root, 'large.txt');
    await writeFile(path, `a${'x'.repeat(1024 * 1024 - 1)}`, 'utf8');
    const tool = editFileTool(root);

    await expect(tool.execute({
      path: 'large.txt',
      old_text: 'a',
      new_text: '中'.repeat(64 * 1024),
    }, new AbortController().signal)).rejects.toThrow(
      'result exceeds 1 MiB',
    );
    expect((await stat(path)).size).toBe(1024 * 1024);
  });

  test('rejects paths outside the workspace and symlink escapes', async () => {
    const outsideFile = join(outside, 'outside.txt');
    await writeFile(outsideFile, 'content', 'utf8');
    await symlink(outsideFile, join(root, 'linked.txt'));
    const tool = editFileTool(root);

    await expect(tool.execute({
      path: outsideFile,
      old_text: 'content',
      new_text: 'changed',
    }, new AbortController().signal)).rejects.toThrow(
      'can only modify files inside the workspace',
    );
    await expect(tool.execute({
      path: 'linked.txt',
      old_text: 'content',
      new_text: 'changed',
    }, new AbortController().signal)).rejects.toThrow(
      'can only modify files inside the workspace',
    );
    expect(await readFile(outsideFile, 'utf8')).toBe('content');
  });

  test.skipIf(process.platform === 'win32')(
    'allows a workspace accessed through a symlink',
    async () => {
      const path = join(root, 'file.txt');
      const alias = join(outside, 'workspace');
      await writeFile(path, 'content', 'utf8');
      await symlink(root, alias);
      const tool = editFileTool(alias);

      await tool.execute({
        path: path,
        old_text: 'content',
        new_text: 'changed',
      }, new AbortController().signal);

      expect(await readFile(path, 'utf8')).toBe('changed');
    },
  );

  test('rejects Git metadata', async () => {
    await mkdir(join(root, '.git'));
    const path = join(root, '.git', 'config');
    await writeFile(path, 'content', 'utf8');
    const tool = editFileTool(root);

    await expect(tool.execute({
      path: '.git/config',
      old_text: 'content',
      new_text: 'changed',
    }, new AbortController().signal)).rejects.toThrow(
      'cannot modify Git metadata',
    );
  });

  test('rejects directories, binary files, and oversized files', async () => {
    await mkdir(join(root, 'directory'));
    await writeFile(
      join(root, 'binary.bin'),
      Buffer.from([0xff, 0xfe, 0xfd]),
    );
    await writeFile(
      join(root, 'large.txt'),
      Buffer.alloc(1024 * 1024 + 1, 0x61),
    );
    const tool = editFileTool(root);
    const signal = new AbortController().signal;

    await expect(tool.execute({
      path: 'directory',
      old_text: 'content',
      new_text: 'changed',
    }, signal)).rejects.toThrow('Path must be a file');
    await expect(tool.execute({
      path: 'binary.bin',
      old_text: 'content',
      new_text: 'changed',
    }, signal)).rejects.toThrow('file is not valid UTF-8 text');
    await expect(tool.execute({
      path: 'large.txt',
      old_text: 'content',
      new_text: 'changed',
    }, signal)).rejects.toThrow('file exceeds 1 MiB');
  });

  test('does not write after cancellation', async () => {
    const path = join(root, 'file.txt');
    await writeFile(path, 'content', 'utf8');
    const tool = editFileTool(root);
    const controller = new AbortController();
    controller.abort();

    await expect(tool.execute({
      path: 'file.txt',
      old_text: 'content',
      new_text: 'changed',
    }, controller.signal)).rejects.toThrow();
    expect(await readFile(path, 'utf8')).toBe('content');
  });

  test.skipIf(process.platform === 'win32')(
    'preserves the BOM and file permissions',
    async () => {
      const path = join(root, 'file.txt');
      await writeFile(path, '\uFEFFcontent', 'utf8');
      await chmod(path, 0o640);
      const tool = editFileTool(root);

      await tool.execute({
        path: 'file.txt',
        old_text: 'content',
        new_text: 'changed',
      }, new AbortController().signal);

      expect(await readFile(path, 'utf8')).toBe('\uFEFFchanged');
      expect((await stat(path)).mode & 0o777).toBe(0o640);
    },
  );

  test.skipIf(process.platform === 'win32')(
    'respects read-only files',
    async () => {
      const path = join(root, 'file.txt');
      await writeFile(path, 'content', 'utf8');
      await chmod(path, 0o444);
      const tool = editFileTool(root);

      await expect(tool.execute({
        path: 'file.txt',
        old_text: 'content',
        new_text: 'changed',
      }, new AbortController().signal)).rejects.toThrow(
        'file is not writable',
      );
    },
  );

  test('describes its constraints and display summary', () => {
    const tool = editFileTool(root);

    expect(tool.description).toContain('Use this for partial changes');
    expect(tool.description).toContain('replace an entire file');
    expect(tool.description).toContain('must match exactly once');
    expect(tool.description).toContain('inside the workspace');
    expect(tool.display?.hideArgs).toEqual([
      'old_text',
      'new_text',
      'replace_all',
    ]);
    expect(tool.parameters).toMatchObject({
      properties: {
        path: {
          description: expect.stringContaining('Existing file path'),
        },
        old_text: {
          description: expect.stringContaining('must be unique'),
        },
        replace_all: {
          description: expect.stringContaining('Pass null for false'),
        },
      },
    });
    expect(tool.display?.target?.({ path: 'src/entry.ts' })).toBe(
      'src/entry.ts',
    );
    expect(tool.display?.facts?.({
      args: {},
      details: {
        replacements: 2,
        firstLine: 3,
        lastLine: 8,
        addedLines: 2,
        removedLines: 1,
      },
      output: '',
    })).toEqual(['2 replacements', 'lines 3-8', '+2 -1']);
  });
});
