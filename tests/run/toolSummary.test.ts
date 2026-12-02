import { describe, expect, test } from 'bun:test';
import { captureToolSummary } from '@/run/toolSummary.ts';
import type { FunctionCall } from '@/model/api/responses/types.ts';
import type { Tool } from '@/tools/types.ts';

function call(arguments_: string): FunctionCall {
  return {
    type: 'function_call',
    call_id: 'call_1',
    name: 'lookup',
    arguments: arguments_,
  };
}

describe('captureToolSummary', () => {
  test('captures a target, bounded args, facts, and UTF-8 bytes', () => {
    const tool: Tool = {
      name: 'lookup',
      description: 'Look up a value',
      parameters: { type: 'object' },
      display: {
        target() {
          return 'workspace item';
        },
        facts({ details }) {
          return [`${(details as { matches: number }).matches} matches`];
        },
      },
      async execute() {
        return 'unused';
      },
    };

    expect(captureToolSummary({
      tool,
      call: call(JSON.stringify({
        path: 'ignored.txt',
        offset: 2,
        token: 'private',
        nested: { value: 1 },
      })),
      details: { matches: 4 },
      output: 'hello🌍',
    })).toEqual({
      target: 'workspace item',
      args: [
        { key: 'offset', value: '2' },
        { key: 'token', value: '[redacted]' },
        { key: 'nested', value: '{"value":1}' },
      ],
      facts: ['4 matches'],
      bytes: 9,
    });
  });

  test('falls back safely for invalid arguments and failing display code', () => {
    const tool: Tool = {
      name: 'lookup',
      description: 'Look up a value',
      parameters: { type: 'object' },
      display: {
        target() {
          throw new Error('bad target');
        },
        facts() {
          throw new Error('bad facts');
        },
      },
      async execute() {
        return 'unused';
      },
    };

    expect(captureToolSummary({
      tool,
      call: call('{'),
      output: '',
    })).toEqual({
      args: [],
      facts: [],
      bytes: 0,
    });

    expect(captureToolSummary({
      tool,
      call: call('{"path":"README.md"}'),
      output: '',
    })).toEqual({
      target: 'README.md',
      args: [],
      facts: [],
      bytes: 0,
    });
  });
});
