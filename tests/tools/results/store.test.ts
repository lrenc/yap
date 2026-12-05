import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { ToolResultStore } from '@/tools/results/store.ts';

describe('ToolResultStore', () => {
  let root: string | undefined;
  let store: ToolResultStore | undefined;

  afterEach(async () => {
    await store?.cleanup();
    store = undefined;
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = undefined;
    }
  });

  test('saves complete content with a readable path', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-results-'));
    store = new ToolResultStore(join(root, 'private'));
    const content = 'one\ntwo\nthree\n';

    const artifact = await store.save({
      tool: 'read_directory',
      content,
    });

    expect(basename(artifact.path)).toMatch(
      /^result_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(artifact).toEqual({
      path: artifact.path,
      tool: 'read_directory',
    });
    expect(artifact.path).toBe(
      join(store.directory, artifact.tool, basename(artifact.path)),
    );
    expect(JSON.stringify(artifact)).toContain(store.directory);
    expect(await store.read(artifact.path)).toBe(content);
  });

  test('streams complete content without joining it first', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-results-'));
    store = new ToolResultStore(join(root, 'private'));
    async function* content() {
      yield 'one\n';
      yield 'two\n';
      yield 'three';
    }

    const artifact = await store.saveStream({
      tool: 'run_command',
      content: content(),
    });

    expect(await store.read(artifact.path)).toBe('one\ntwo\nthree');
  });

  test('returns undefined for an unknown path', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-results-'));
    store = new ToolResultStore(root);

    expect(await store.read(join(root, 'result_missing'))).toBeUndefined();
  });

  test('uses private permissions for result directories and files', async () => {
    if (process.platform === 'win32') {
      return;
    }
    root = await fs.mkdtemp(join(tmpdir(), 'yap-results-'));
    store = new ToolResultStore(join(root, 'private'));

    const artifact = await store.save({
      tool: 'read_file',
      content: 'content',
    });

    expect((await fs.stat(store.directory)).mode & 0o777).toBe(0o700);
    expect((await fs.stat(artifact.path)).mode & 0o777).toBe(0o600);
  });

  test('cleans only files created by the store', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-results-'));
    store = new ToolResultStore(root);
    const artifact = await store.save({
      tool: 'read_file',
      content: 'content',
    });
    const unrelated = join(root, 'keep.txt');
    await fs.writeFile(unrelated, 'keep');

    await store.cleanup();

    expect(await fs.readFile(unrelated, 'utf8')).toBe('keep');
    await expect(store.read(artifact.path))
      .rejects.toThrow('Tool result store has been disposed');
    await expect(store.save({
      tool: 'read_file',
      content: 'later',
    })).rejects.toThrow('Tool result store has been disposed');
    await store.cleanup();
  });

  test('rejects tool names that could escape the result directory', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-results-'));
    store = new ToolResultStore(root);

    await expect(store.save({
      tool: '../escape',
      content: 'content',
    })).rejects.toThrow('Invalid tool name');
  });

  test('does not save when the operation is cancelled', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-results-'));
    store = new ToolResultStore(root);
    const controller = new AbortController();
    controller.abort();

    await expect(store.save({
      tool: 'read_directory',
      content: 'content',
      signal: controller.signal,
    })).rejects.toThrow();
    expect(await fs.readdir(root)).toEqual([]);
  });

  test('cleanup waits for queued saves before removing results', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-results-'));
    store = new ToolResultStore(root);

    const save = store.save({
      tool: 'read_directory',
      content: 'x'.repeat(1024 * 1024),
    });
    const cleanup = store.cleanup();
    const artifact = await save;
    await cleanup;

    await expect(store.read(artifact.path))
      .rejects.toThrow('Tool result store has been disposed');
    expect(await fs.readdir(root)).toEqual([]);
  });

  test('a save queued after cleanup is rejected', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-results-'));
    store = new ToolResultStore(root);

    const cleanup = store.cleanup();
    const save = store.save({
      tool: 'read_directory',
      content: 'content',
    });

    await cleanup;
    await expect(save).rejects.toThrow('Tool result store has been disposed');
  });
});
