import {
  mkdtemp,
  open,
  rm,
  type FileHandle,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * 将完整命令输出暂存到私有临时文件
 */
export class OutputSpool {
  directory: string;
  stdoutPath: string;
  stderrPath: string;

  #stdoutFile: FileHandle | null;
  #stderrFile: FileHandle | null;

  private constructor(
    directory: string,
    stdoutPath: string,
    stderrPath: string,
    stdoutFile: FileHandle,
    stderrFile: FileHandle,
  ) {
    this.directory = directory;
    this.stdoutPath = stdoutPath;
    this.stderrPath = stderrPath;
    this.#stdoutFile = stdoutFile;
    this.#stderrFile = stderrFile;
  }

  static async create(
    signal: AbortSignal,
    root = tmpdir(),
  ): Promise<OutputSpool> {
    signal.throwIfAborted();
    const directory = await mkdtemp(join(root, 'yap-command-'));
    const stdoutPath = join(directory, 'stdout');
    const stderrPath = join(directory, 'stderr');
    let stdoutFile: FileHandle | undefined;
    let stderrFile: FileHandle | undefined;
    try {
      stdoutFile = await open(stdoutPath, 'wx', 0o600);
      stderrFile = await open(stderrPath, 'wx', 0o600);
      signal.throwIfAborted();
      return new OutputSpool(
        directory,
        stdoutPath,
        stderrPath,
        stdoutFile,
        stderrFile,
      );
    } catch (error) {
      await stdoutFile?.close().catch(() => {});
      await stderrFile?.close().catch(() => {});
      await rm(directory, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }

  get stdout(): FileHandle {
    if (!this.#stdoutFile) {
      throw new Error('Command stdout spool is closed');
    }
    return this.#stdoutFile;
  }

  get stderr(): FileHandle {
    if (!this.#stderrFile) {
      throw new Error('Command stderr spool is closed');
    }
    return this.#stderrFile;
  }

  async close(): Promise<void> {
    const stdout = this.#stdoutFile;
    const stderr = this.#stderrFile;
    const [stdoutResult, stderrResult] = await Promise.allSettled([
      stdout?.close() ?? Promise.resolve(),
      stderr?.close() ?? Promise.resolve(),
    ]);
    let failure: unknown;
    if (stdoutResult.status === 'fulfilled') {
      this.#stdoutFile = null;
    } else {
      failure ??= stdoutResult.reason;
    }
    if (stderrResult.status === 'fulfilled') {
      this.#stderrFile = null;
    } else {
      failure ??= stderrResult.reason;
    }
    if (failure !== undefined) {
      throw failure;
    }
  }

  async dispose(): Promise<void> {
    await this.close().catch(() => this.close()).catch(() => {});
    await rm(this.directory, { recursive: true, force: true }).catch(() => {});
  }
}
