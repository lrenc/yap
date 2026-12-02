import { describe, expect, test } from 'bun:test';
import { checkToolRequirements } from '@/tools/system.ts';
import type { Tool, ToolRequirement } from '@/tools/types.ts';

function tool(
  name: string,
  requirements: readonly ToolRequirement[],
): Tool {
  return {
    name,
    description: name,
    parameters: { type: 'object' },
    requirements,
    async execute() {
      return 'ok';
    },
  };
}

describe('checkToolRequirements', () => {
  test('groups missing commands shared by multiple tools', async () => {
    const missing = `yap-missing-${process.pid}-${Date.now()}`;
    const issues = await checkToolRequirements([
      tool('first', [
        { command: process.execPath },
        { command: missing, name: 'missing utility' },
      ]),
      tool('second', [{ command: missing }]),
    ]);

    expect(issues).toEqual([{
      command: missing,
      name: 'missing utility',
      tools: ['first', 'second'],
    }]);
  });

  test('accepts a runnable absolute command', async () => {
    expect(await checkToolRequirements([
      tool('node', [{ command: process.execPath }]),
    ])).toEqual([]);
  });
});
