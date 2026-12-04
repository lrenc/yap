import {
  lstat,
  realpath,
  stat,
} from 'node:fs/promises';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  sep,
} from 'node:path';
import type { Stats } from 'node:fs';
import { pathResolver } from './path.ts';

export interface FileTarget {
  root: string;
  target: string;
  info: Stats;
}

export interface WriteTarget {
  root: string;
  target: string;
  info?: Stats | undefined;
}

/**
 * 解析一个已存在的工作区文件目标
 */
export async function resolveFile(
  directory: string,
  path: string,
  toolName: string,
): Promise<FileTarget> {
  const resolvePath = pathResolver(directory);
  const root = await realpath(resolvePath('.'));
  const target = await realpath(resolvePath(path));
  checkTarget(root, target, toolName);
  return {
    root,
    target,
    info: await stat(target),
  };
}

/**
 * 解析一个允许尚不存在的工作区写入目标
 */
export async function resolveWrite(
  directory: string,
  path: string,
  toolName: string,
): Promise<WriteTarget> {
  const resolvePath = pathResolver(directory);
  const root = await realpath(resolvePath('.'));
  const requested = resolvePath(path);
  let entry: Stats | undefined;
  try {
    entry = await lstat(requested);
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') {
      throw new Error(`Cannot resolve ${path}`, { cause: error });
    }
  }

  let target: string;
  let info: Stats | undefined;
  if (entry === undefined) {
    target = await resolveMissing(requested, path);
  } else {
    try {
      target = await realpath(requested);
      info = await stat(target);
    } catch (error) {
      throw new Error(`Cannot resolve ${path}`, { cause: error });
    }
  }

  checkTarget(root, target, toolName);
  return {
    root,
    target,
    ...(info === undefined ? {} : { info }),
  };
}

async function resolveMissing(
  requested: string,
  displayPath: string,
): Promise<string> {
  const missing: string[] = [];
  let current = requested;
  while (true) {
    try {
      const existing = await realpath(current);
      const info = await stat(existing);
      if (missing.length > 0 && !info.isDirectory()) {
        throw new Error(
          `Cannot write ${displayPath}: parent path is not a directory`,
        );
      }
      return join(existing, ...missing);
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') {
        throw error;
      }
      const parent = dirname(current);
      if (parent === current) {
        throw new Error(`Cannot resolve ${displayPath}`, { cause: error });
      }
      missing.unshift(basename(current));
      current = parent;
    }
  }
}

function checkTarget(
  root: string,
  target: string,
  toolName: string,
): void {
  if (!isInside(root, target)) {
    throw new Error(
      `${toolName} can only modify files inside the workspace`,
    );
  }
  if (isGitMetadata(root, target)) {
    throw new Error(`${toolName} cannot modify Git metadata`);
  }
}

function isInside(root: string, target: string): boolean {
  const path = relative(root, target);
  return path === ''
    || (
      !isAbsolute(path)
      && path !== '..'
      && !path.startsWith(`..${sep}`)
    );
}

function isGitMetadata(root: string, target: string): boolean {
  return relative(root, target)
    .split(sep)
    .some(part => part.toLowerCase() === '.git');
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}
