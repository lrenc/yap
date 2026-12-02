import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PromptStore } from '@/prompt/store.ts';

describe('prompt store', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = undefined;
    }
  });

  test('creates, lists, updates, reads, and deletes prompts', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-prompt-'));
    const store = new PromptStore(root);

    await store.create('中文提示词', 'first');
    expect(await store.list()).toEqual(['中文提示词']);
    expect(await store.read('中文提示词')).toBe('first');

    await store.update('中文提示词', 'second');
    expect(await store.read('中文提示词')).toBe('second');

    await store.delete('中文提示词');
    expect(await store.list()).toEqual([]);
  });

  test('rejects invalid names and empty content', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-prompt-'));
    const store = new PromptStore(root);

    await expect(store.create('../bad', 'text')).rejects
      .toThrow('Invalid prompt name');
    await expect(store.create('review', '  ')).rejects
      .toThrow('Prompt must not be empty');
  });

  test('serializes concurrent creates and continues after failure', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-prompt-'));
    const store = new PromptStore(root);

    const results = await Promise.allSettled([
      store.create('review', 'first'),
      store.create('review', 'second'),
      store.create('other', 'third'),
    ]);

    expect(results[0]?.status).toBe('fulfilled');
    expect(results[1]?.status).toBe('rejected');
    expect(results[2]?.status).toBe('fulfilled');
    expect(await store.read('review')).toBe('first');
    expect(await store.list()).toEqual(['other', 'review']);
  });

  test('repairs permissions before reading Prompt content', async () => {
    if (process.platform === 'win32') {
      return;
    }
    root = await fs.mkdtemp(join(tmpdir(), 'yap-prompt-'));
    const store = new PromptStore(root);
    await store.create('review', 'Review carefully');
    const path = join(root, 'review.md');
    await fs.chmod(path, 0o644);

    expect(await store.read('review')).toBe('Review carefully');
    expect((await fs.stat(path)).mode & 0o777).toBe(0o600);
  });

  test('rejects missing updates and duplicate creates', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-prompt-'));
    const store = new PromptStore(root);

    await expect(store.update('review', 'text'))
      .rejects.toThrow('Prompt not found');
    await store.create('review', 'first');
    await expect(store.create('review', 'second'))
      .rejects.toThrow('Prompt already exists');
    await store.delete('review');
    await expect(store.delete('review'))
      .rejects.toThrow('Prompt not found');
  });

  test('lists only valid Prompt files', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-prompt-'));
    const store = new PromptStore(root);
    await fs.writeFile(join(root, 'review.md'), 'review');
    await fs.writeFile(join(root, 'notes.txt'), 'notes');
    await fs.writeFile(join(root, 'bad name.md'), 'bad');
    await fs.mkdir(join(root, 'folder.md'));

    expect(await store.list()).toEqual(['review']);
  });

  test('validates names, missing files, empty content, and invalid targets', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-prompt-'));
    const store = new PromptStore(root);

    await expect(store.read('../bad'))
      .rejects.toThrow('Invalid prompt name');
    expect(await store.read('missing')).toBeUndefined();

    await fs.mkdir(join(root, 'folder.md'));
    await expect(store.update('folder', 'text'))
      .rejects.toThrow('Prompt must be a file');

    await fs.writeFile(join(root, 'empty.md'), '  \n');
    await expect(store.read('empty'))
      .rejects.toThrow('Prompt must not be empty');
  });
});
