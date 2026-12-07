import fs from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readText, writeTextAtom } from '@/utils/file.ts';
import { ensureDirectory, repairPermissions } from '@/utils/secure.ts';
import { isValidContent, isValidName } from './validate.ts';

export class PromptStore {
  directory: string;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(directory = join(homedir(), '.yap', 'prompts')) {
    this.directory = directory;
  }

  /**
   * 列出目录中的有效 Prompt 名称
   */
  list() {
    return this.#enqueue(async () => {
      await ensureDirectory(this.directory);
      const entries = await fs.readdir(this.directory, {
        withFileTypes: true,
      });
      const names: string[] = [];
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.md')) {
          continue;
        }
        const name = entry.name.slice(0, -3);
        if (!isValidName(name)) {
          continue;
        }
        await this.#secure(this.#filePath(name));
        names.push(name);
      }
      return names.sort();
    });
  }

  /**
   * 读取 Prompt 内容，不存在时返回 undefined
   */
  read(name: string) {
    return this.#enqueue(async () => {
      const path = this.#filePath(name);
      await this.#secure(path);
      const text = await readText(path);
      if (text === undefined) {
        return;
      }
      if (!isValidContent(text)) {
        throw new Error(`Prompt must not be empty: ${path}`);
      }
      return text;
    });
  }

  /**
   * 创建新的 Prompt 文件
   */
  create(name: string, text: string) {
    return this.#enqueue(() => this.#save(name, text, false));
  }

  /**
   * 更新已有的 Prompt 文件
   */
  update(name: string, text: string) {
    return this.#enqueue(() => this.#save(name, text, true));
  }

  /**
   * 删除指定的 Prompt 文件
   */
  delete(name: string) {
    return this.#enqueue(async () => {
      const path = this.#filePath(name);
      await this.#secure(path);
      try {
        await fs.unlink(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          throw new Error(`Prompt not found: ${path}`);
        }
        throw new Error(`Cannot delete prompt: ${path}`, {
          cause: error,
        });
      }
    });
  }

  /**
   * 检查并修复指定路径的权限
   */
  async #secure(path: string) {
    const warning = await repairPermissions(path, 0o600);
    if (warning) {
      throw new Error(warning);
    }
  }

  /**
   * 校验内容并创建或更新 Prompt 文件
   */
  async #save(
    name: string, text: string, exists: boolean,
  ) {
    const path = this.#filePath(name);
    if (!isValidContent(text)) {
      throw new Error(`Prompt must not be empty: ${path}`);
    }
    await ensureDirectory(this.directory);
    let current = false;
    try {
      const stats = await fs.lstat(path);
      if (!stats.isFile()) {
        throw new Error(`Prompt must be a file: ${path}`);
      }
      current = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
    if (current !== exists) {
      throw new Error(
        current
          ? `Prompt already exists: ${path}`
          : `Prompt not found: ${path}`,
      );
    }
    try {
      await writeTextAtom(path, text);
    } catch (error) {
      throw new Error(`Cannot save prompt: ${path}`, {
        cause: error,
      });
    }
  }

  /**
   * 校验名称并生成对应的 Prompt 文件路径
   */
  #filePath(name: string) {
    if (!isValidName(name)) {
      throw new Error('Invalid prompt name');
    }
    return join(this.directory, `${name}.md`);
  }

  /**
   * 串行执行 Prompt 操作
   */
  #enqueue<T>(operation: () => Promise<T>) {
    const result = this.#queue.then(operation);
    this.#queue = result.catch(() => {});
    return result;
  }
}
