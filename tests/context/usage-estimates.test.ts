import { describe, expect, test } from 'bun:test';
import { TokenUsageManager } from '../../src/context/usage/manager.ts';
import type { HistoryEntry } from '../../src/context/types.ts';
import type {
  FunctionTool,
  ResponseInputItem,
} from '../../src/model/provider/openai/types.ts';

const tokenUsage = new TokenUsageManager();

const user: ResponseInputItem = {
  role: 'user',
  content: 'hello',
};

const tool: FunctionTool = {
  type: 'function',
  name: 'lookup',
  description: 'Look up a value',
  parameters: { type: 'object' },
};

describe('TokenUsageManager estimates', () => {
  test('estimates UTF-8 text conservatively', () => {
    expect(tokenUsage.estimateContent('')).toBe(0);
    expect(tokenUsage.estimateContent('abc')).toBe(1);
    expect(tokenUsage.estimateContent('😀')).toBe(2);
    expect(tokenUsage.estimateContent('你好')).toBe(2);
  });

  test('estimates string and array input consistently', () => {
    expect(tokenUsage.estimateInput({
      input: 'hello',
    })).toBe(tokenUsage.estimateInput({
      input: [user],
    }));
  });

  test('includes instructions and tool definitions', () => {
    const base = tokenUsage.estimateInput({ input: [user] });
    const withExtras = tokenUsage.estimateInput({
      input: [user],
      instructions: 'be concise',
      tools: [tool],
    });
    const toolOnly = tokenUsage.estimateInput({
      input: [],
      tools: [tool],
    });

    expect(withExtras).toBe(
      base
      + tokenUsage.estimateContent('be concise')
      + 4
      + toolOnly,
    );
  });

  test('estimates every history entry type', () => {
    const entries: HistoryEntry[] = [
      {
        type: 'user',
        message: { role: 'user', content: 'hello' },
      },
      {
        type: 'response',
        responseId: 'response',
        output: [{
          type: 'message',
          id: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'world' }],
        }],
      },
      {
        type: 'toolResult',
        result: {
          type: 'function_call_output',
          call_id: 'call',
          output: '42',
        },
      },
    ];

    for (const entry of entries) {
      expect(tokenUsage.estimateEntries([entry])).toBeGreaterThan(0);
    }
  });
});
