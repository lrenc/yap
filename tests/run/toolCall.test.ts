import { describe, expect, test } from 'bun:test';
import { executeTool } from '@/run/toolCall.ts';
import type { FunctionCall } from '@/model/api/responses/types.ts';
import type { Tool } from '@/tools/types.ts';

function call(
  name: string,
  args: string = '{"value":"hello"}',
): FunctionCall {
  return {
    type: 'function_call',
    call_id: 'call_1',
    name,
    arguments: args,
  };
}

const echo: Tool = {
  name: 'echo',
  description: 'Echo',
  parameters: { type: 'object' },
  async execute(args) {
    return {
      output: JSON.stringify(args),
      details: { received: true },
    };
  },
};

describe('executeTool', () => {
  test('parses arguments and preserves structured tool details', async () => {
    const result = await executeTool({
      tools: [echo],
      call: call('echo'),
      signal: new AbortController().signal,
    });

    expect(result).toEqual({
      status: 'completed',
      output: '{"value":"hello"}',
      details: { received: true },
    });
    expect(result.details).not.toBeUndefined();
  });

  test('turns unknown tools and malformed arguments into errors', async () => {
    const signal = new AbortController().signal;

    expect(await executeTool({
      tools: [echo],
      call: call('missing'),
      signal,
    })).toEqual({
      status: 'error',
      output: '{"error":"Unknown tool: missing"}',
    });
    expect(await executeTool({
      tools: [echo],
      call: call('echo', '{'),
      signal,
    })).toMatchObject({
      status: 'error',
      output: expect.stringContaining('JSON'),
    });
  });

  test('rejects invalid tool results and reports errors consistently', async () => {
    const invalid: Tool = {
      ...echo,
      async execute() {
        return { output: 42 } as never;
      },
    };
    const failing: Tool = {
      ...echo,
      async execute() {
        throw 'boom';
      },
    };
    const signal = new AbortController().signal;

    expect(await executeTool({
      tools: [invalid],
      call: call('echo'),
      signal,
    })).toEqual({
      status: 'error',
      output: '{"error":"Tool output must be a string"}',
    });
    expect(await executeTool({
      tools: [failing],
      call: call('echo'),
      signal,
    })).toEqual({
      status: 'error',
      output: '{"error":"Tool failed."}',
    });
  });

  test('distinguishes interruption from ordinary tool failure', async () => {
    const controller = new AbortController();
    const interrupted: Tool = {
      ...echo,
      async execute() {
        throw new Error('stopped');
      },
    };
    controller.abort();

    expect(await executeTool({
      tools: [interrupted],
      call: call('echo'),
      signal: controller.signal,
    })).toEqual({
      status: 'error',
      output: JSON.stringify({
        error: 'Tool interrupted; may have partially completed.',
      }),
    });
  });

  test('passes duration progress callbacks to tools', async () => {
    const progress: Tool = {
      ...echo,
      async execute(_args, _signal, context) {
        context?.onDurationStart?.();
        context?.onDurationEnd?.(25);
        return 'ok';
      },
    };
    let starts = 0;
    let durationMs: number | undefined;

    expect(await executeTool({
      tools: [progress],
      call: call('echo'),
      signal: new AbortController().signal,
      onDurationStart() {
        starts += 1;
      },
      onDurationEnd(value) {
        durationMs = value;
      },
    })).toMatchObject({ status: 'completed', output: 'ok' });
    expect(starts).toBe(1);
    expect(durationMs).toBe(25);
  });

  test('preserves execution duration when a tool fails', async () => {
    const failing: Tool = {
      ...echo,
      async execute(_args, _signal, context) {
        context?.onDurationEnd?.(42);
        throw new Error('stopped');
      },
    };

    expect(await executeTool({
      tools: [failing],
      call: call('echo'),
      signal: new AbortController().signal,
    })).toEqual({
      status: 'error',
      output: '{"error":"stopped"}',
      details: { durationMs: 42 },
    });
  });
});
