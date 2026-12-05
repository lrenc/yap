import type { FunctionCall } from '@/model/api/responses/types.ts';
import type { Tool, ToolResult } from '@/tools/types.ts';
import type { ToolOutcome } from './types.ts';

export async function executeTool({
  tools,
  call,
  signal,
  onDurationStart,
  onDurationEnd,
}: {
  tools: readonly Tool[];
  call: FunctionCall;
  signal: AbortSignal;
  onDurationStart?: () => void;
  onDurationEnd?: (durationMs: number) => void;
}): Promise<ToolOutcome> {
  let durationMs: number | undefined;
  try {
    const tool = tools.find(item => item.name === call.name);
    if (!tool) {
      throw new Error(`Unknown tool: ${call.name}`);
    }
    const value = await tool.execute(
      JSON.parse(call.arguments),
      signal,
      {
        ...(onDurationStart === undefined
          ? {}
          : { onDurationStart }),
        onDurationEnd(value: number) {
          durationMs = value;
          onDurationEnd?.(value);
        },
      },
    );
    const result: ToolResult = typeof value === 'string'
      ? { output: value }
      : value;
    if (!result || typeof result.output !== 'string') {
      throw new Error('Tool output must be a string');
    }
    return {
      status: result.isError ? 'error' : 'completed',
      output: result.output,
      details: structuredClone(result.details),
    };
  } catch (error) {
    let message = 'Tool failed.';
    if (signal.aborted) {
      message = 'Tool interrupted; may have partially completed.';
    } else if (error instanceof Error) {
      message = error.message;
    }
    return {
      status: 'error',
      output: JSON.stringify({ error: message }),
      ...(durationMs === undefined
        ? {}
        : { details: { durationMs } }),
    };
  }
}
