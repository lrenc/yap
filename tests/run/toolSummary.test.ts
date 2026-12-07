import { describe, expect, test } from 'bun:test';
import { captureToolSummary } from '@/run/toolSummary.ts';
import { MAX_DIFF_LINE_CHARS } from '@/tools/internal/diff.ts';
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

  test('captures display-only diffs and hides replacement arguments', () => {
    const tool: Tool = {
      name: 'edit_file',
      description: 'Edit a file',
      parameters: { type: 'object' },
      display: {
        hideArgs: ['old_text', 'new_text'],
        diff() {
          return {
            lines: [
              { kind: 'removed', oldLine: 2, text: 'before' },
              { kind: 'added', newLine: 2, text: 'after' },
            ],
            truncated: false,
          };
        },
      },
      async execute() {
        return 'unused';
      },
    };

    expect(captureToolSummary({
      tool,
      call: call(JSON.stringify({
        path: 'file.txt',
        old_text: 'before',
        new_text: 'after',
      })),
      details: {},
      output: 'Edited file.txt',
    })).toEqual({
      target: 'file.txt',
      args: [],
      facts: [],
      bytes: 15,
      diff: {
        lines: [
          { kind: 'removed', oldLine: 2, text: 'before' },
          { kind: 'added', newLine: 2, text: 'after' },
        ],
        truncated: false,
      },
    });
  });

  test('captures a request to hide elapsed tool duration', () => {
    const tool: Tool = {
      name: 'command',
      description: 'Run a command',
      parameters: { type: 'object' },
      display: {
        hideDuration: true,
      },
      async execute() {
        return 'unused';
      },
    };

    expect(captureToolSummary({
      tool,
      call: call('{}'),
      output: '',
    })).toMatchObject({
      hideDuration: true,
    });
  });

  test('preserves long tool targets for natural wrapping', () => {
    const target = `git add ${'x'.repeat(200)}`;
    const tool: Tool = {
      name: 'command',
      description: 'Run a command',
      parameters: { type: 'object' },
      display: {
        target() {
          return target;
        },
      },
      async execute() {
        return 'unused';
      },
    };

    expect(captureToolSummary({
      tool,
      call: call('{}'),
      output: '',
    }).target).toBe(target);
  });

  test('bounds extremely long tool targets', () => {
    const target = `git add ${'x'.repeat(2_000)}`;
    const tool: Tool = {
      name: 'command',
      description: 'Run a command',
      parameters: { type: 'object' },
      display: {
        target() {
          return target;
        },
      },
      async execute() {
        return 'unused';
      },
    };

    const summary = captureToolSummary({
      tool,
      call: call('{}'),
      output: '',
    });

    expect(summary.target).toHaveLength(512);
    expect(summary.target).toEndWith('...');
  });

  test('bounds diff line text supplied by a custom tool', () => {
    const tool: Tool = {
      name: 'custom_edit',
      description: 'Edit a file',
      parameters: { type: 'object' },
      display: {
        diff() {
          return {
            lines: [{
              kind: 'added',
              newLine: 1,
              text: 'x'.repeat(100_000),
            }],
            truncated: false,
          };
        },
      },
      async execute() {
        return 'unused';
      },
    };

    const summary = captureToolSummary({
      tool,
      call: call('{}'),
      details: {},
      output: '',
    });

    expect(summary.diff?.lines[0]?.text).toHaveLength(
      MAX_DIFF_LINE_CHARS,
    );
    expect(summary.diff?.lines[0]?.text).toEndWith('...');
    expect(summary.diff?.truncated).toBe(true);
  });
});
