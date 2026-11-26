import { describe, expect, test } from 'bun:test';
import {
  estimateContent,
  estimateEntries,
  estimateInput,
} from '../../src/context/usage/estimates.ts';
import type { HistoryEntry } from '../../src/context/types.ts';
import type {
  FunctionTool,
  ResponseInputItem,
} from '../../src/model/provider/openai/types.ts';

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

describe('token estimates', () => {
  test('estimates UTF-8 text conservatively', () => {
    expect(estimateContent('')).toBe(0);
    expect(estimateContent('abc')).toBe(1);
    expect(estimateContent('😀')).toBe(2);
    expect(estimateContent('你好')).toBe(2);
  });

  test('estimates string and array input consistently', () => {
    expect(estimateInput({
      input: 'hello',
    })).toBe(estimateInput({
      input: [user],
    }));
  });

  test('includes instructions and tool definitions', () => {
    const base = estimateInput({ input: [user] });
    const withExtras = estimateInput({
      input: [user],
      instructions: 'be concise',
      tools: [tool],
    });
    const toolOnly = estimateInput({
      input: [],
      tools: [tool],
    });

    expect(withExtras).toBe(
      base
      + estimateContent('be concise')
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
      expect(estimateEntries([entry])).toBeGreaterThan(0);
    }
  });
});
