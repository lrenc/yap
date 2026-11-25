import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readJson, writeFileAtomic, writeJson } from '../../src/utils/file.ts';

describe('writeFileAtomic', () => {
  let root = '';

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yap-write-test-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('creates parent directories and writes text', async () => {
    const target = join(root, 'nested', 'directory', 'settings.json');

    await writeFileAtomic(target, '{"enabled":true}');

    expect(await readFile(target, 'utf8')).toBe('{"enabled":true}');
    expect(await readdir(join(root, 'nested', 'directory'))).toEqual([
      'settings.json',
    ]);
  });

  test('writes binary data without modification', async () => {
    const target = join(root, 'data.bin');
    const data = new Uint8Array([0, 1, 2, 253, 254, 255]);

    await writeFileAtomic(target, data);

    expect(new Uint8Array(await readFile(target))).toEqual(data);
  });

  test('replaces an existing file and leaves no temporary files', async () => {
    const target = join(root, 'config.json');
    await writeFile(target, 'old');

    await writeFileAtomic(target, 'new');

    expect(await readFile(target, 'utf8')).toBe('new');
    expect(await readdir(root)).toEqual(['config.json']);
  });

  test('preserves the mode of an existing file', async () => {
    if (process.platform === 'win32') {
      return;
    }

    const target = join(root, 'private.json');
    await writeFile(target, 'old', { mode: 0o640 });
    await chmod(target, 0o640);

    await writeFileAtomic(target, 'new');

    expect((await stat(target)).mode & 0o777).toBe(0o640);
  });

  test('applies an explicit mode to a new file', async () => {
    if (process.platform === 'win32') {
      return;
    }

    const target = join(root, 'private.json');

    await writeFileAtomic(target, 'new', { mode: 0o600 });

    expect((await stat(target)).mode & 0o777).toBe(0o600);
  });

  test('rejects symbolic-link targets without changing either file', async () => {
    if (process.platform === 'win32') {
      return;
    }

    const target = join(root, 'target.json');
    const link = join(root, 'link.json');
    await writeFile(target, 'old');
    await symlink(target, link);

    await expect(writeFileAtomic(link, 'new')).rejects.toThrow(
      'Atomic writes require a regular file',
    );

    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect(await readFile(target, 'utf8')).toBe('old');
  });

  test('rejects directory targets and cleans up', async () => {
    const target = join(root, 'directory');
    await mkdir(target);

    await expect(writeFileAtomic(target, 'new')).rejects.toThrow(
      'Atomic writes require a regular file',
    );
    expect(await readdir(root)).toEqual(['directory']);
  });

  test('does nothing when the signal is already aborted', async () => {
    const target = join(root, 'aborted.json');
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));

    await expect(
      writeFileAtomic(target, 'new', { signal: controller.signal }),
    ).rejects.toThrow('cancelled');

    expect(await readdir(root)).toEqual([]);
  });

  test('stops retrying when cancelled during a Windows rename delay', async () => {
    const target = join(root, 'retry.json');
    await writeFile(target, 'old');
    const controller = new AbortController();
    const originalPlatform = process.platform;
    const originalRename = fs.rename;
    let calls = 0;

    Object.defineProperty(process, 'platform', {
      configurable: true,
      value: 'win32',
    });
    Object.defineProperty(fs, 'rename', {
      configurable: true,
      value: async () => {
        calls += 1;
        setTimeout(() => {
          controller.abort(new Error('cancelled'));
        }, 0);
        const error = new Error('busy') as NodeJS.ErrnoException;
        error.code = 'EPERM';
        throw error;
      },
    });

    try {
      await expect(writeFileAtomic(target, 'new', {
        signal: controller.signal,
      })).rejects.toThrow('cancelled');
    } finally {
      Object.defineProperty(process, 'platform', {
        configurable: true,
        value: originalPlatform,
      });
      Object.defineProperty(fs, 'rename', {
        configurable: true,
        value: originalRename,
      });
    }

    expect(calls).toBe(1);
    expect(await readFile(target, 'utf8')).toBe('old');
    expect(await readdir(root)).toEqual(['retry.json']);
  });

  test('cleans up the temporary file when writing data fails', async () => {
    const target = join(root, 'invalid.json');

    await expect(
      writeFileAtomic(target, {} as never),
    ).rejects.toThrow();

    expect(await readdir(root)).toEqual([]);
  });
});

async function captureError(action: () => Promise<unknown>): Promise<Error> {
  try {
    await action();
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
    throw new Error(`Expected an Error, received ${String(error)}`);
  }
  throw new Error('Expected action to reject');
}

describe('JSON utilities', () => {
  let root = '';

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yap-json-test-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('returns null for a missing file', async () => {
    expect(await readJson(join(root, 'missing.json'))).toBeNull();
  });

  test('reads JSON with a UTF-8 BOM', async () => {
    const target = join(root, 'bom.json');
    await writeFile(target, '\uFEFF{"enabled":true}', 'utf8');

    expect(await readJson(target)).toEqual({ enabled: true });
  });

  test('passes parsed JSON through a validation callback', async () => {
    const target = join(root, 'settings.json');
    await writeFile(target, '{"value":42}', 'utf8');

    const result = await readJson<number>(target, value => {
      if (
        typeof value !== 'object'
        || value === null
        || !('value' in value)
        || typeof value.value !== 'number'
      ) {
        throw new TypeError('Invalid settings');
      }
      return value.value;
    });

    expect(result).toBe(42);
  });

  test('propagates validation callback errors unchanged', async () => {
    const target = join(root, 'settings.json');
    await writeFile(target, '{"value":42}', 'utf8');
    const failure = new TypeError('Validation failed');

    const error = await captureError(() => readJson(target, () => {
      throw failure;
    }));

    expect(error).toBe(failure);
  });

  test('reports malformed JSON with the original cause', async () => {
    const target = join(root, 'broken.json');
    await writeFile(target, '{"broken"', 'utf8');

    const error = await captureError(() => readJson(target));

    expect(error.message).toBe(`Invalid JSON in ${target}`);
    expect(error.cause).toBeInstanceOf(SyntaxError);
  });

  test('wraps non-ENOENT read failures', async () => {
    const target = join(root, 'directory');
    await mkdir(target);

    const error = await captureError(() => readJson(target));

    expect(error.message).toBe(`Cannot read JSON file ${target}`);
    expect(error.cause).toBeInstanceOf(Error);
  });

  test('writes formatted JSON with a trailing newline', async () => {
    const target = join(root, 'nested', 'settings.json');

    await writeJson(target, { enabled: true });

    expect(await readFile(target, 'utf8')).toBe(
      '{\n  "enabled": true\n}\n',
    );
  });

  test('rejects values that serialize to undefined', async () => {
    const target = join(root, 'undefined.json');

    await expect(writeJson(target, undefined)).rejects.toThrow(
      `Cannot serialize JSON for ${target}`,
    );
  });

  test('reports circular values as serialization failures', async () => {
    const target = join(root, 'circular.json');
    const value: Record<string, unknown> = {};
    value.self = value;

    const error = await captureError(() => writeJson(target, value));

    expect(error.message).toBe(`Cannot serialize JSON for ${target}`);
    expect(error.cause).toBeInstanceOf(TypeError);
  });

  test('wraps file-system write failures', async () => {
    const target = join(root, 'directory');
    await mkdir(target);

    const error = await captureError(() => writeJson(target, {}));

    expect(error.message).toBe(`Cannot write JSON file ${target}`);
    expect(error.cause).toBeInstanceOf(Error);
  });

  test('preserves the abort reason without wrapping it', async () => {
    const target = join(root, 'aborted.json');
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));

    await expect(
      writeJson(target, {}, { signal: controller.signal }),
    ).rejects.toThrow('cancelled');
  });
});
