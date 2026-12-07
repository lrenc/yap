import { z } from 'zod';
import { defineTool } from '@/tools/define.ts';
import { hasKey, numberDetail, stringArg } from '@/tools/internal/display.ts';
import { MAX_OUTPUT_BYTES } from '@/tools/internal/limits.ts';
import { truncateWithNotice } from '@/tools/internal/truncate.ts';
import { formatDuration } from '@/utils/duration.ts';
import { errorMessage } from '@/utils/error.ts';
import { outputSize, renderOutput, renderOutputChunks } from './output.ts';
import { runCommandProcess } from './process.ts';
import type { Tool, ToolApprovalHandler, ToolExecutionContext, ToolResult } from '@/tools/types.ts';
import type { ToolResultStore } from '@/tools/results/store.ts';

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
    description: `Run a shell command from the workspace with the current user's permissions and return its exit status, stdout, and stderr. It is not sandboxed, and stdin is unavailable. The user must approve every command first. There is no timeout. Output is limited to ${MAX_OUTPUT_BYTES / 1024} KiB; a larger complete result is saved for later inspection.`,
    parameters: z.strictObject({
      command: z.string().trim().min(1).describe(
        'Shell command to run in the workspace.',
      ),
    }),
    display: {
      target(args) {
        return stringArg(args, 'command');
      },
      facts({ details }) {
        const facts: string[] = [];
        if (hasKey(details, 'exitCode')) {
          const exitCode = numberDetail(details, 'exitCode');
          if (exitCode !== undefined) {
            facts.push(`exit ${exitCode}`);
          } else {
            const signal = stringArg(details, 'signal');
            if (signal !== undefined) {
              facts.push(`signal ${signal}`);
            }
          }
        }
        const durationMs = numberDetail(details, 'durationMs');
        if (
          durationMs !== undefined
          && Number.isFinite(durationMs)
          && durationMs >= 0
        ) {
          facts.push(formatDuration(durationMs));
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

        let notice: string | undefined;
        if (!limitReached) {
          notice = undefined;
        } else if (artifact) {
          notice = `${MAX_OUTPUT_BYTES / 1024} KiB limit reached. Full result saved to ${artifact.path}.`;
        } else {
          notice = `${MAX_OUTPUT_BYTES / 1024} KiB limit reached. Full result could not be saved: ${errorMessage(saveFailure)}`;
        }
        const output = truncateWithNotice(
          rendered,
          notice,
          MAX_OUTPUT_BYTES,
        );

        return {
          output,
          details: {
            exitCode: completed.exitCode,
            signal: completed.signal,
            durationMs: completed.durationMs,
            ...(artifact ? { result: artifact } : {}),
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
