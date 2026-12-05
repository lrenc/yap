import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test';
import {
  access,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCommandTool } from '@/tools/commands/runCommand.ts';
import { MAX_OUTPUT_BYTES } from '@/tools/internal/limits.ts';
import { ToolResultStore } from '@/tools/results/store.ts';
import type {
  ToolApprovalHandler,
  ToolApprovalRequest,
  ToolResult,
} from '@/tools/types.ts';
import type { ToolResultArtifact } from '@/tools/results/types.ts';

describe('runCommandTool', () => {
  let root = '';
  let results: ToolResultStore;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yap-run-command-'));
    results = new ToolResultStore(join(root, '.results'));
  });

  afterEach(async () => {
    await results.cleanup();
    await rm(root, { recursive: true, force: true });
  });

  test('waits for approval before starting the command', async () => {
    await writeFile(
      join(root, 'run.js'),
      "require('node:fs').writeFileSync('ran.txt', 'ok');"
      + "process.stdout.write('done')",
    );
    let request: ToolApprovalRequest | undefined;
    let decide: ((approved: boolean) => void) | undefined;
    const approval: ToolApprovalHandler = (value) => {
      request = value;
      return new Promise(resolve => {
        decide = resolve;
      });
    };
    const tool = runCommandTool({ directory: root, results, approval });
    const signal = new AbortController().signal;
    const execution = tool.execute({ command: 'node run.js' }, signal);

    await waitFor(() => decide !== undefined);
    expect(await exists(join(root, 'ran.txt'))).toBe(false);
    expect(request).toEqual({
      title: 'Would you like to run this command?',
      detail: 'node run.js',
    });

    decide?.(true);
    expect(await execution).toMatchObject({
      output: '[exit code: 0]\ndone',
      details: { exitCode: 0, signal: null },
    });
    expect(await readFile(join(root, 'ran.txt'), 'utf8')).toBe('ok');
  });

  test('reports execution time only after approval', async () => {
    await writeFile(join(root, 'quick.js'), 'process.stdout.write("done")');
    let decide: ((approved: boolean) => void) | undefined;
    const events: string[] = [];
    const tool = runCommandTool({
      directory: root,
      results,
      approval: async () => {
        events.push('approval requested');
        return new Promise(resolve => {
          decide = approved => {
            events.push('approved');
            resolve(approved);
          };
        });
      },
    });
    const execution = tool.execute({
      command: 'node quick.js',
    }, new AbortController().signal, {
      onDurationStart() {
        events.push('duration started');
      },
    });

    await waitFor(() => decide !== undefined);
    await new Promise(resolve => setTimeout(resolve, 100));
    decide?.(true);
    const result = await execution as ToolResult;
    const details = result.details as {
      exitCode: number;
      durationMs: number;
    };

    expect(events).toEqual([
      'approval requested',
      'approved',
      'duration started',
    ]);
    expect(details.exitCode).toBe(0);
    expect(details.durationMs).toBeGreaterThanOrEqual(0);
    expect(tool.display?.facts?.({
      args: {},
      details,
      output: result.output,
    })).toEqual(['exit 0', expect.stringMatching(/\d+ ms|\d+\.\ds|\d+s/u)]);
  });

  test('displays duration when a failed command has no exit code', () => {
    const tool = runCommandTool({
      directory: root,
      results,
      approval: async () => true,
    });

    expect(tool.display?.facts?.({
      args: {},
      details: { durationMs: 42 },
      output: '{"error":"Tool interrupted"}',
    })).toEqual(['42 ms']);
  });

  test('does not run a denied or unapproved command', async () => {
    await writeFile(
      join(root, 'run.js'),
      "require('node:fs').writeFileSync('ran.txt', 'ok')",
    );
    const denied = runCommandTool({
      directory: root,
      results,
      approval: async () => false,
    });
    const unavailable = runCommandTool({ directory: root, results });
    const signal = new AbortController().signal;

    await expect(denied.execute({ command: 'node run.js' }, signal))
      .rejects.toThrow('Command execution denied');
    await expect(unavailable.execute({ command: 'node run.js' }, signal))
      .rejects.toThrow('Command approval is unavailable');
    expect(await exists(join(root, 'ran.txt'))).toBe(false);
  });

  test('reports non-zero exits as command errors', async () => {
    await writeFile(
      join(root, 'fail.js'),
      "process.stdout.write('out');"
      + "process.stderr.write('broken'); process.exit(3)",
    );
    const tool = runCommandTool({
      directory: root,
      results,
      approval: async () => true,
    });

    expect(await tool.execute({
      command: 'node fail.js',
    }, new AbortController().signal)).toMatchObject({
      output: '[exit code: 3]\nout\n[stderr]\nbroken',
      details: { exitCode: 3, signal: null },
      isError: true,
    });
  });

  test.skipIf(process.platform === 'win32')(
    'terminates the command process group when cancelled',
    async () => {
      await writeFile(
        join(root, 'spawn.js'),
        "const { spawn } = require('node:child_process');"
        + "const { writeFileSync } = require('node:fs');"
        + "const child = spawn(process.execPath,"
        + "['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });"
        + "writeFileSync('child.pid', String(child.pid));"
        + "setInterval(() => {}, 1000)",
      );
      const controller = new AbortController();
      let endedDuration: number | undefined;
      const tool = runCommandTool({
        directory: root,
        results,
        approval: async () => true,
      });
      const execution = tool.execute({
        command: 'node spawn.js',
      }, controller.signal, {
        onDurationEnd(durationMs) {
          endedDuration = durationMs;
        },
      });

      await waitFor(() => exists(join(root, 'child.pid')));
      const pid = Number(await readFile(join(root, 'child.pid'), 'utf8'));
      expect(processRunning(pid)).toBe(true);

      controller.abort();
      await expect(execution).rejects.toMatchObject({ name: 'AbortError' });
      expect(endedDuration).toBeGreaterThanOrEqual(0);
      await waitFor(() => !processRunning(pid));
    },
  );

  test('runs small commands when temporary output storage is unavailable', async () => {
    const tool = runCommandTool({
      directory: root,
      results,
      approval: async () => true,
      spoolDirectory: join(root, 'missing', 'spool'),
    });

    expect(await tool.execute({
      command: 'printf ok',
    }, new AbortController().signal)).toMatchObject({
      output: '[exit code: 0]\nok',
      details: { exitCode: 0 },
    });
  });

  test('discards large output after spooling setup fails', async () => {
    const size = 4 * 1_024 * 1_024;
    await writeFile(
      join(root, 'large.js'),
      `process.stdout.write('x'.repeat(${size}))`,
    );
    const tool = runCommandTool({
      directory: root,
      results,
      approval: async () => true,
      spoolDirectory: join(root, 'missing', 'spool'),
    });

    const result = await tool.execute({
      command: 'node large.js',
    }, new AbortController().signal) as ToolResult;

    expect(result.output).toContain('Full result could not be saved');
    expect(result.details).toMatchObject({ exitCode: 0, signal: null });
    expect(Buffer.byteLength(result.output, 'utf8'))
      .toBeLessThanOrEqual(MAX_OUTPUT_BYTES);
  });

  test('saves complete oversized output through ToolResultStore', async () => {
    const size = MAX_OUTPUT_BYTES + 100;
    await writeFile(
      join(root, 'large.js'),
      `process.stdout.write('x'.repeat(${size}))`,
    );
    const tool = runCommandTool({
      directory: root,
      results,
      approval: async () => true,
    });

    const result = await tool.execute({
      command: 'node large.js',
    }, new AbortController().signal) as ToolResult;
    const details = result.details as {
      result: { path: string };
    };
    const full = await results.read(details.result.path);

    expect(full).toContain(`[exit code: 0]\n${'x'.repeat(size)}`);
    expect(result.output).toContain('16 KiB limit reached');
    expect(result.output).toContain(
      `Full result saved to ${details.result.path}`,
    );
    expect(Buffer.byteLength(result.output, 'utf8'))
      .toBeLessThanOrEqual(MAX_OUTPUT_BYTES);
  });

  test('preserves complete stdout and stderr across lazy spool activation', async () => {
    const stdout = 'x'.repeat(20_000);
    const stderr = 'y'.repeat(20_000);
    await writeFile(
      join(root, 'streams.js'),
      `process.stdout.write('${stdout}');`
      + `process.stderr.write('${stderr}')`,
    );
    const tool = runCommandTool({
      directory: root,
      results,
      approval: async () => true,
    });

    const result = await tool.execute({
      command: 'node streams.js',
    }, new AbortController().signal) as ToolResult;
    const details = result.details as {
      result: { path: string };
    };

    expect(await results.read(details.result.path)).toBe(
      `[exit code: 0]\n${stdout}\n[stderr]\n${stderr}`,
    );
  });

  test('finishes command timing before saving oversized output', async () => {
    const size = MAX_OUTPUT_BYTES + 1_024;
    await writeFile(
      join(root, 'large.js'),
      `process.stdout.write('x'.repeat(${size}))`,
    );
    const delayed = new DelayedResultStore(join(root, 'delayed-results'), 250);
    const tool = runCommandTool({
      directory: root,
      results: delayed,
      approval: async () => true,
    });
    let durationEnd: number | undefined;

    const result = await tool.execute({
      command: 'node large.js',
    }, new AbortController().signal, {
      onDurationEnd(durationMs) {
        durationEnd = durationMs;
      },
    }) as ToolResult;

    expect(durationEnd).toBe(
      (result.details as { durationMs: number }).durationMs,
    );
  });

  test('keeps the command result when the artifact cannot be saved', async () => {
    const size = MAX_OUTPUT_BYTES + 1_024;
    await writeFile(
      join(root, 'large.js'),
      `process.stdout.write('x'.repeat(${size}))`,
    );
    const failing = new FailingResultStore(join(root, 'failed-results'));
    const tool = runCommandTool({
      directory: root,
      results: failing,
      approval: async () => true,
    });

    const result = await tool.execute({
      command: 'node large.js',
    }, new AbortController().signal) as ToolResult;

    expect(result.output).toContain('Full result could not be saved');
    expect(result.output).toContain('disk full');
    expect(result.details).toMatchObject({
      exitCode: 0,
      signal: null,
    });
    expect(Buffer.byteLength(result.output, 'utf8'))
      .toBeLessThanOrEqual(MAX_OUTPUT_BYTES);
  });
});

class FailingResultStore extends ToolResultStore {
  override saveStream(
    _options: {
      tool: string;
      content: AsyncIterable<string>;
      signal?: AbortSignal;
    },
  ): Promise<ToolResultArtifact> {
    return Promise.reject(new Error('disk full'));
  }
}

class DelayedResultStore extends ToolResultStore {
  #delayMs: number;

  constructor(directory: string, delayMs: number) {
    super(directory);
    this.#delayMs = delayMs;
  }

  override async saveStream(
    options: {
      tool: string;
      content: AsyncIterable<string>;
      signal?: AbortSignal;
    },
  ): Promise<ToolResultArtifact> {
    await new Promise(resolve => setTimeout(resolve, this.#delayMs));
    return super.saveStream(options);
  }
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

function processRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(
  check: () => boolean | Promise<boolean>,
): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!(await check())) {
    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for approval');
    }
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
