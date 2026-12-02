import fs from 'node:fs/promises';
import { isWindows } from './env.ts';

/**
 * 创建私有目录并确保权限为 0700
 */
export async function ensureDirectory(path: string): Promise<void> {
  await fs.mkdir(path, { recursive: true, mode: 0o700 });
  const stats = await fs.lstat(path);
  if (!stats.isDirectory()) {
    throw new Error(`Path must be a directory: ${path}`);
  }
  if (!isWindows() && (stats.mode & 0o7777) !== 0o700) {
    await fs.chmod(path, 0o700);
  }
}

/**
 * 检查已有路径并修复权限
 */
export async function repairPermissions(
  path: string,
  mode: 0o700 | 0o600,
): Promise<string | undefined> {
  let stats;
  try {
    stats = await fs.lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return;
    }
    return `Cannot repair permissions: ${path}`;
  }
  const directory = mode === 0o700;
  if (directory ? !stats.isDirectory() : !stats.isFile()) {
    throw new Error(`Path has the wrong type: ${path}`);
  }
  if (!isWindows() && (stats.mode & 0o7777) !== mode) {
    try {
      await fs.chmod(path, mode);
    } catch {
      return `Cannot repair permissions: ${path}`;
    }
  }
}
