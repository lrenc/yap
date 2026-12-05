import { z } from 'zod';
import { defineTool } from '@/tools/define.ts';
import { MAX_OUTPUT_BYTES } from '@/tools/internal/limits.ts';
import type { ToolResultStore } from '@/tools/results/store.ts';
import type {
  Tool,
  ToolApprovalHandler,
  ToolExecutionContext,
  ToolResult,
} from '@/tools/types.ts';
import { formatDuration } from '@/utils/duration.ts';
import { errorMessage } from '@/utils/error.ts';
import {
  limitOutput,
  outputSize,
  renderOutput,
  renderOutputChunks,
} from './output.ts';
import { runCommandProcess } from './process.ts';

interface RunCommandOptions {
  directory?: string;
  results: ToolResultStore;
  approval?: ToolApprovalHandler;
  spoolDirectory?: string;
}

/**
 * 创建需审批后在工作目录中执行 shell 命令的工具
 */
export function runCommandTool({
  directory = process.cwd(),
  results,
  approval,
  spoolDirectory,
}: RunCommandOptions): Tool {
  return defineTool({
    name: 'run_command',
    description:
      `Run a shell command from the workspace with the current user's permissions and return its exit status, stdout, and stderr. It is not sandboxed, and stdin is unavailable. The user must approve every command first. There is no timeout. Output is limited to ${MAX_OUTPUT_BYTES / 1024} KiB; a larger complete result is saved for later inspection.`,
    parameters: z.strictObject({
      command: z.string().trim().min(1).describe(
        'Shell command to run in the workspace.',
      ),
    }),
    display: {
      target(args) {
        return typeof args === 'object'
          && args !== null
          && 'command' in args
          && typeof args.command === 'string'
          ? args.command
          : undefined;
      },
      facts({ details }) {
        if (
          typeof details !== 'object'
          || details === null
        ) {
          return [];
        }
        const facts: string[] = [];
        if ('exitCode' in details) {
          const exitCode = details.exitCode;
          if (typeof exitCode === 'number') {
            facts.push(`exit ${exitCode}`);
          } else if (
            'signal' in details
            && typeof details.signal === 'string'
          ) {
            facts.push(`signal ${details.signal}`);
          }
        }
        if (
          'durationMs' in details
          && typeof details.durationMs === 'number'
          && Number.isFinite(details.durationMs)
          && details.durationMs >= 0
        ) {
          facts.push(formatDuration(details.durationMs));
        }
        return facts;
      },
      hideArgs: ['command'],
      hideDuration: true,
    },
    async execute(
      { command }: { command: string },
      signal: AbortSignal,
      context: ToolExecutionContext,
    ) {
      if (!approval) {
        throw new Error('Command approval is unavailable');
      }
      const approved = await approval({
        title: 'Would you like to run this command?',
        detail: command,
      }, signal);
      signal.throwIfAborted();
      if (!approved) {
        throw new Error('Command execution denied');
      }

      const completed = await runCommandProcess({
        command,
        cwd: directory,
        signal,
        context,
        ...(spoolDirectory === undefined ? {} : { spoolDirectory }),
      });
      try {
        signal.throwIfAborted();
        const rendered = renderOutput(completed);
        const limitReached = outputSize(completed) > MAX_OUTPUT_BYTES;
        let artifact;
        let saveFailure: unknown;
        if (limitReached) {
          if (completed.spool) {
            try {
              artifact = await results.saveStream({
                tool: 'run_command',
                content: renderOutputChunks(completed, signal),
                signal,
              });
            } catch (error) {
              signal.throwIfAborted();
              saveFailure = error;
            }
          } else {
            saveFailure = completed.spoolFailure
              ?? new Error('Temporary output storage is unavailable');
          }
        }
        signal.throwIfAborted();

        const notice = !limitReached
          ? undefined
          : artifact
            ? `${MAX_OUTPUT_BYTES / 1024} KiB limit reached. `
              + `Full result saved to ${artifact.path}.`
            : `${MAX_OUTPUT_BYTES / 1024} KiB limit reached. `
              + 'Full result could not be saved: '
              + `${errorMessage(saveFailure)}`;
        const output = limitOutput(rendered, notice);

        return {
          output,
          details: {
            exitCode: completed.exitCode,
            signal: completed.signal,
            durationMs: completed.durationMs,
            ...(artifact === undefined ? {} : { result: artifact }),
          },
          ...(completed.exitCode === 0 && completed.signal === null
            ? {}
            : { isError: true }),
        } satisfies ToolResult;
      } finally {
        await completed.dispose();
      }
    },
  });
}
