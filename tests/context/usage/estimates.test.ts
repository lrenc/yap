import { describe, expect, test } from 'bun:test';
import {
  estimateContent,
  estimateContext,
  estimateEntries,
  estimateInput,
} from '@/context/usage/estimates.ts';
import type {
  ResponseUsage,
} from '@/model/api/responses/types.ts';
import type {
  HistoryEntry,
  RequestInfo,
} from '@/run/types.ts';

const source = {
  providerId: 'test',
  api: 'responses',
  modelId: 'test',
} as const;

const request: RequestInfo = {
  model: 'test',
  endpoint: 'https://example.test/responses',
  signature: 'signature',
  contextStart: 0,
  hasExtraInput: false,
};

function response(
  usage: ResponseUsage,
  modelId = 'test',
): HistoryEntry {
  return {
    type: 'response',
    source: {
      ...source,
      modelId,
    },
    output: [{
      type: 'message',
      id: 'response',
      role: 'assistant',
      content: [{ type: 'output_text', text: 'done' }],
    }],
    usage,
    request: {
      ...request,
      model: modelId,
    },
  };
}

describe('token estimates', () => {
  test('estimates UTF-8 text conservatively', () => {
    expect(estimateContent('')).toBe(0);
    expect(estimateContent('abc')).toBe(1);
    expect(estimateContent('😀')).toBe(2);
    expect(estimateContent('你好')).toBe(2);
  });

  test('includes instructions and tool definitions', () => {
    const input = [{ role: 'user' as const, content: 'hello' }];
    const base = estimateInput({ input });
    const full = estimateInput({
      input,
      instructions: 'be concise',
      tools: [{
        type: 'function',
        name: 'lookup',
        description: 'Look up',
        parameters: { type: 'object' },
      }],
    });

    expect(full).toBeGreaterThan(base);
  });

  test('calibrates compatible usage and estimates later entries', () => {
    const tail: HistoryEntry = {
      type: 'user',
      content: 'tail',
    };
    const history = [
      response({
        input_tokens: 80,
        output_tokens: 20,
        total_tokens: 100,
      }),
      tail,
    ];

    expect(estimateContext({
      params: {
        model: 'test',
        input: [],
      },
      history,
      contextStart: 0,
      request,
      target: source,
    })).toBe(100 + estimateEntries([tail], source));
  });

  test('does not calibrate another model source', () => {
    const params = {
      model: 'test',
      input: 'current',
    };
    const history = [
      response({
        input_tokens: 80,
        output_tokens: 20,
        total_tokens: 100,
      }, 'other'),
    ];

    expect(estimateContext({
      params,
      history,
      contextStart: 0,
      request,
      target: source,
    })).toBe(estimateInput(params));
  });
});
