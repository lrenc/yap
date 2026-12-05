import { randomUUID } from 'node:crypto';
import fs, { type FileHandle } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { isWindows } from './env.ts';

/**
 * 读取并解析 JSON，不存在时返回 null
 */
export async function readJson<T>(
  path: string, parse?: (value: unknown) => T,
): Promise<T | null> {
  let text: string;
  try {
    text = await fs.readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw new Error(`Cannot read ${path}`, {
      cause: error,
    });
  }
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid JSON in ${path}`, {
      cause: error,
    });
  }
  return parse ? parse(value) : value as T;
}

/**
 * 读取文本，不存在时返回 undefined
 */
export async function readText(
  path: string,
): Promise<string | undefined> {
  try {
    return await fs.readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw new Error(`Cannot read ${path}`, {
      cause: error,
    });
  }
}

/**
 * 序列化数据并原子写入文件
 */
export function writeJsonAtom(
  path: string, value: unknown, mode = 0o600,
): Promise<void> {
  let text: string;
  try {
    const json = JSON.stringify(value, null, 2);
    if (json === undefined) {
      throw new TypeError('Value is not serializable');
    }
    text = `${json}\n`;
  } catch (error) {
    throw new Error(`Cannot serialize ${path}`, {
      cause: error,
    });
  }
  return writeAtom(path, text, mode);
}

/**
 * 写入 UTF-8 文本
 */
export async function writeText(
  path: string,
  text: string,
  mode = 0o600,
  signal?: AbortSignal,
): Promise<void> {
  try {
    signal?.throwIfAborted();
    await fs.mkdir(dirname(path), {
      recursive: true, mode: 0o700,
    });
    await fs.writeFile(path, text, {
      encoding: 'utf8',
      mode,
      ...(signal ? { signal } : {}),
    });
    signal?.throwIfAborted();
    if (!isWindows()) {
      await fs.chmod(path, mode);
    }
  } catch (error) {
    throw new Error(`Cannot write ${path}`, {
      cause: error,
    });
  }
}

/**
 * 将字符串的 UTF-8 字节完整写入当前文件位置
 */
export async function writeAll(
  file: FileHandle,
  chunk: string,
): Promise<void> {
  const bytes = Buffer.from(chunk, 'utf8');
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesWritten } = await file.write(
      bytes,
      offset,
      bytes.length - offset,
      null,
    );
    if (bytesWritten === 0) {
      throw new Error('Cannot write file data');
    }
    offset += bytesWritten;
  }
}

/**
 * 原子写入 UTF-8 文本的选项
 */
export interface WriteAtomOptions {
  directoryMode?: number;
  exactMode?: boolean;
  replace?: boolean;
}

/**
 * 原子替换 UTF-8 文本
 */
export async function writeTextAtom(
  path: string,
  text: string,
  mode = 0o600,
  options: WriteAtomOptions = {},
): Promise<void> {
  await writeAtom(path, text, mode, options);
}

/**
 * 通过临时文件原子替换目标文件
 */
async function writeAtom(
  path: string,
  text: string,
  mode: number,
  {
    directoryMode = 0o700,
    exactMode = true,
    replace = true,
  }: WriteAtomOptions = {},
): Promise<void> {
  const directory = dirname(path);
  await fs.mkdir(directory, {
    recursive: true, mode: directoryMode,
  });
  const temp = join(
    directory,
    `.${basename(path)}.${randomUUID()}.tmp`,
  );
  let file: FileHandle | null = null;
  let created = false;
  try {
    file = await fs.open(temp, 'wx', mode);
    created = true;
    await file.writeFile(text);
    if (exactMode && !isWindows()) {
      await file.chmod(mode);
    }
    await file.sync();
    await file.close();
    file = null;
    if (replace) {
      await fs.rename(temp, path);
    } else {
      await fs.link(temp, path);
      await fs.unlink(temp);
    }
    created = false;
  } catch (error) {
    await file?.close().catch(() => {});
    if (created) {
      await fs.unlink(temp).catch(() => {});
    }
    throw new Error(`Cannot write ${path}`, {
      cause: error,
    });
  }
}
