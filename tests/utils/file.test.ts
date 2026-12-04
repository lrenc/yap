import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  readJson,
  readText,
  writeText,
  writeTextAtom,
  writeJsonAtom,
} from '@/utils/file.ts';

describe('text file writers', () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) {
      await fs.rm(root, { recursive: true, force: true });
      root = undefined;
    }
  });

  test('writeText creates and overwrites a regular text file', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-write-text-'));
    const path = join(root, 'nested', 'file.txt');

    await writeText(path, 'first');
    await writeText(path, 'second');

    expect(await fs.readFile(path, 'utf8')).toBe('second');
    expect((await fs.readdir(join(root, 'nested')))).toEqual(['file.txt']);
  });

  test('writeTextAtom atomically replaces an existing file', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-write-text-'));
    const path = join(root, 'nested', 'file.txt');

    await writeTextAtom(path, 'first');
    await writeTextAtom(path, 'second');

    expect(await fs.readFile(path, 'utf8')).toBe('second');
    expect((await fs.readdir(join(root, 'nested')))).toEqual(['file.txt']);
  });

  test('writeTextAtom can create without replacing a file', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-write-text-'));
    const path = join(root, 'nested', 'file.txt');

    await writeTextAtom(path, 'first', 0o600, { replace: false });
    await expect(writeTextAtom(
      path,
      'second',
      0o600,
      { replace: false },
    )).rejects.toThrow('Cannot write');

    expect(await fs.readFile(path, 'utf8')).toBe('first');
    expect(await fs.readdir(join(root, 'nested'))).toEqual(['file.txt']);
  });

  test('readText returns undefined for missing files and wraps read errors', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-write-text-'));

    expect(await readText(join(root, 'missing.txt'))).toBeUndefined();
    await fs.mkdir(join(root, 'directory'));
    await expect(readText(join(root, 'directory')))
      .rejects.toThrow('Cannot read');
  });

  test('reads JSON with a BOM and passes parsed values to the validator', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-json-'));
    const path = join(root, 'value.json');
    await fs.writeFile(path, '\ufeff{"value":42}');

    expect(await readJson(path)).toEqual({ value: 42 });
    expect(await readJson(
      path,
      value => (value as { value: number }).value + 1,
    )).toBe(43);
  });

  test('returns null for missing JSON and reports malformed JSON', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-json-'));
    const missing = join(root, 'missing.json');
    const invalid = join(root, 'invalid.json');
    await fs.writeFile(invalid, '{');

    expect(await readJson(missing)).toBeNull();
    await expect(readJson(invalid))
      .rejects.toThrow(`Invalid JSON in ${invalid}`);
  });

  test('propagates validator errors and wraps non-file read failures', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-json-'));
    const path = join(root, 'value.json');
    await fs.writeFile(path, '{}');
    const failure = new Error('validation failed');

    await expect(readJson(path, () => {
      throw failure;
    })).rejects.toBe(failure);
    await fs.mkdir(join(root, 'directory'));
    await expect(readJson(join(root, 'directory')))
      .rejects.toThrow('Cannot read');
  });

  test('writes formatted JSON and rejects unserializable values', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-json-'));
    const path = join(root, 'nested', 'value.json');

    await writeJsonAtom(path, { value: 42 });

    expect(await fs.readFile(path, 'utf8'))
      .toBe('{\n  "value": 42\n}\n');
    expect(() => writeJsonAtom(path, undefined))
      .toThrow(`Cannot serialize ${path}`);
  });

  test('respects explicit text modes and pre-aborted signals', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'yap-write-text-'));
    const path = join(root, 'file.txt');
    await writeText(path, 'text', 0o640);

    if (process.platform !== 'win32') {
      expect((await fs.stat(path)).mode & 0o777).toBe(0o640);
    }

    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    await expect(writeText(
      join(root, 'cancelled.txt'),
      'text',
      0o600,
      controller.signal,
    )).rejects.toThrow('Cannot write');
  });
});
