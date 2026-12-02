import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readText, writeText } from '../../utils/file.ts';
import { ensureDirectory } from '../../utils/secure.ts';
import type { ToolResultArtifact } from './types.ts';

/**
 * 保存超出工具输出限制的完整文本结果
 */
export class ToolResultStore {
  directory: string;

  #artifacts = new Map<string, ToolResultArtifact>();
  #queue: Promise<unknown> = Promise.resolve();
  #disposed = false;

  constructor(
    directory = join(tmpdir(), 'yap'),
  ) {
    this.directory = resolve(directory);
  }

  /**
   * 保存完整结果并返回引用及可读取路径
   */
  save({ tool, content, signal }: {
    tool: string;
    content: string;
    signal?: AbortSignal;
  }): Promise<ToolResultArtifact> {
    return this.#enqueue(() => this.#save(tool, content, signal));
  }

  /**
   * 通过结果路径读取完整内容
   */
  read(path: string): Promise<string | undefined> {
    return this.#enqueue(() => this.#read(path));
  }

  /**
   * 等待进行中的操作完成后删除当前 Store 创建的全部结果
   */
  cleanup(): Promise<void> {
    return this.#enqueue(() => this.#cleanup());
  }

  async #save(
    tool: string, content: string, signal?: AbortSignal,
  ): Promise<ToolResultArtifact> {
    this.#assertActive();
    signal?.throwIfAborted();
    const toolDirectory = this.#toolDirectory(tool);
    const path = join(toolDirectory, `result_${randomUUID()}`);
    try {
      await ensureDirectory(toolDirectory);
      await writeText(path, content, 0o600, signal);
      signal?.throwIfAborted();
    } catch (error) {
      await fs.unlink(path).catch(() => {});
      await fs.rmdir(toolDirectory).catch(() => {});
      throw error;
    }
    const artifact: ToolResultArtifact = {
      path,
      tool,
    };
    this.#artifacts.set(path, artifact);
    return artifact;
  }

  async #read(path: string): Promise<string | undefined> {
    this.#assertActive();
    if (!this.#artifacts.has(path)) {
      return;
    }
    return readText(path);
  }

  async #cleanup(): Promise<void> {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const path of this.#artifacts.keys()) {
      await fs.unlink(path).catch(() => {});
    }
    const tools = new Set(
      [...this.#artifacts.values()].map(artifact => artifact.tool),
    );
    this.#artifacts.clear();
    for (const tool of tools) {
      await fs.rmdir(this.#toolDirectory(tool)).catch(() => {});
    }
  }

  #toolDirectory(tool: string): string {
    if (!/^[a-zA-Z0-9_-]+$/u.test(tool)) {
      throw new Error(`Invalid tool name: ${tool}`);
    }
    return join(this.directory, tool);
  }

  #assertActive(): void {
    if (this.#disposed) {
      throw new Error('Tool result store has been disposed');
    }
  }

  #enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(operation);
    this.#queue = result.catch(() => {});
    return result;
  }
}
