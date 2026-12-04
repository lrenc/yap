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
import { writeFileTool } from '@/tools/files/writeFile.ts';
import type { ToolResult } from '@/tools/types.ts';

describe('writeFileTool', () => {
  let root = '';
  let outside = '';

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yap-write-file-'));
    outside = await mkdtemp(join(tmpdir(), 'yap-write-outside-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });

  test('creates a file and missing parent directories', async () => {
    const tool = writeFileTool(root);

    const result = await tool.execute({
      path: 'src/nested/file.txt',
      content: 'one\r\ntwo\n',
    }, new AbortController().signal) as ToolResult;

    expect(await readFile(
      join(root, 'src', 'nested', 'file.txt'),
      'utf8',
    )).toBe('one\r\ntwo\n');
    expect(result.output).toBe(
      'Created src/nested/file.txt: 2 lines.',
    );
    expect(result.details).toMatchObject({
      created: true,
      bytes: 9,
      lines: 2,
      addedLines: 2,
      removedLines: 0,
    });
  });

  test('replaces existing content and preserves file permissions', async () => {
    const path = join(root, 'file.txt');
    await writeFile(path, 'old\ncontent\n', 'utf8');
    await chmod(path, 0o640);
    const tool = writeFileTool(root);

    const result = await tool.execute({
      path: 'file.txt',
      content: 'new\n',
    }, new AbortController().signal) as ToolResult;

    expect(await readFile(path, 'utf8')).toBe('new\n');
    expect(result.output).toBe('Wrote file.txt: 1 line.');
    expect(result.details).toMatchObject({
      created: false,
      bytes: 4,
      lines: 1,
      addedLines: 1,
      removedLines: 2,
    });
    if (process.platform !== 'win32') {
      expect((await stat(path)).mode & 0o777).toBe(0o640);
    }
  });

  test('writes an empty file', async () => {
    const tool = writeFileTool(root);

    const result = await tool.execute({
      path: 'empty.txt',
      content: '',
    }, new AbortController().signal) as ToolResult;

    expect(await readFile(join(root, 'empty.txt'), 'utf8')).toBe('');
    expect(result.output).toBe('Created empty.txt: 0 lines.');
    expect(result.details).toMatchObject({
      created: true,
      bytes: 0,
      lines: 0,
    });
  });

  test('rejects directory paths without creating anything', async () => {
    const tool = writeFileTool(root);
    const signal = new AbortController().signal;

    for (const path of ['newdir/', 'newdir/.', 'newdir/..']) {
      await expect(tool.execute({
        path,
        content: 'content',
      }, signal)).rejects.toThrow(
        'path must name a file, not a directory',
      );
    }
    expect(await stat(join(root, 'newdir')).then(
      () => true,
      () => false,
    )).toBe(false);
  });

  test.skipIf(process.platform === 'win32')(
    'uses workspace permissions and respects the umask',
    async () => {
      const tool = writeFileTool(root);
      const umask = process.umask();

      await tool.execute({
        path: 'nested/file.txt',
        content: 'content',
      }, new AbortController().signal);

      expect(
        (await stat(join(root, 'nested'))).mode & 0o777,
      ).toBe(0o755 & ~umask);
      expect(
        (await stat(join(root, 'nested', 'file.txt'))).mode & 0o777,
      ).toBe(0o666 & ~umask);
    },
  );

  test('rejects paths outside the workspace and symlink escapes', async () => {
    const outsideFile = join(outside, 'outside.txt');
    const outsideDirectory = join(outside, 'directory');
    await writeFile(outsideFile, 'outside', 'utf8');
    await mkdir(outsideDirectory);
    await symlink(outsideFile, join(root, 'linked.txt'));
    await symlink(outsideDirectory, join(root, 'linked-directory'));
    const tool = writeFileTool(root);
    const signal = new AbortController().signal;

    await expect(tool.execute({
      path: outsideFile,
      content: 'changed',
    }, signal)).rejects.toThrow(
      'can only modify files inside the workspace',
    );
    await expect(tool.execute({
      path: 'linked.txt',
      content: 'changed',
    }, signal)).rejects.toThrow(
      'can only modify files inside the workspace',
    );
    await expect(tool.execute({
      path: 'linked-directory/new.txt',
      content: 'changed',
    }, signal)).rejects.toThrow(
      'can only modify files inside the workspace',
    );
    expect(await readFile(outsideFile, 'utf8')).toBe('outside');
  });

  test('allows a workspace accessed through a symlink', async () => {
    const alias = join(outside, 'workspace');
    await symlink(root, alias);
    const tool = writeFileTool(alias);

    await tool.execute({
      path: join(root, 'nested', 'file.txt'),
      content: 'content',
    }, new AbortController().signal);

    expect(await readFile(join(root, 'nested', 'file.txt'), 'utf8'))
      .toBe('content');
  });

  test('rejects Git metadata before creating it', async () => {
    const tool = writeFileTool(root);

    await expect(tool.execute({
      path: '.git/config',
      content: 'content',
    }, new AbortController().signal)).rejects.toThrow(
      'cannot modify Git metadata',
    );
    expect(await stat(join(root, '.git')).then(
      () => true,
      () => false,
    )).toBe(false);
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
    const tool = writeFileTool(root);
    const signal = new AbortController().signal;

    await expect(tool.execute({
      path: 'directory',
      content: 'content',
    }, signal)).rejects.toThrow('Path must be a file');
    await expect(tool.execute({
      path: 'binary.bin',
      content: 'content',
    }, signal)).rejects.toThrow(
      'existing file is not valid UTF-8 text',
    );
    await expect(tool.execute({
      path: 'large.txt',
      content: 'content',
    }, signal)).rejects.toThrow('existing file exceeds 1 MiB');
  });

  test('rejects oversized and binary content', async () => {
    const tool = writeFileTool(root);
    const signal = new AbortController().signal;

    await expect(tool.execute({
      path: 'large.txt',
      content: 'a'.repeat(1024 * 1024 + 1),
    }, signal)).rejects.toThrow();
    await expect(tool.execute({
      path: 'binary.bin',
      content: 'before\0after',
    }, signal)).rejects.toThrow('content must not contain binary data');
  });

  test('does not write after cancellation', async () => {
    const tool = writeFileTool(root);
    const controller = new AbortController();
    controller.abort();

    await expect(tool.execute({
      path: 'cancelled.txt',
      content: 'content',
    }, controller.signal)).rejects.toThrow();
    expect(await stat(join(root, 'cancelled.txt')).then(
      () => true,
      () => false,
    )).toBe(false);
  });

  test.skipIf(process.platform === 'win32')(
    'respects read-only existing files',
    async () => {
      const path = join(root, 'file.txt');
      await writeFile(path, 'content', 'utf8');
      await chmod(path, 0o444);
      const tool = writeFileTool(root);

      await expect(tool.execute({
        path: 'file.txt',
        content: 'changed',
      }, new AbortController().signal)).rejects.toThrow(
        'file is not writable',
      );
      expect(await readFile(path, 'utf8')).toBe('content');
    },
  );

  test('describes its constraints and display summary', () => {
    const tool = writeFileTool(root);

    expect(tool.description).toContain('Create a new');
    expect(tool.description).toContain('do not use it for partial modifications');
    expect(tool.description).toContain('inside the workspace');
    expect(tool.display?.hideArgs).toEqual(['content']);
    expect(tool.parameters).toMatchObject({
      properties: {
        path: {
          description: expect.stringContaining('File path'),
        },
        content: {
          description: expect.stringContaining('Complete UTF-8'),
        },
      },
    });
    expect(tool.display?.target?.({ path: 'src/entry.ts' })).toBe(
      'src/entry.ts',
    );
    expect(tool.display?.facts?.({
      args: {},
      details: {
        created: false,
        lines: 12,
        addedLines: 4,
        removedLines: 2,
      },
      output: '',
    })).toEqual(['replaced', '12 lines', '+4 -2']);
  });
});
