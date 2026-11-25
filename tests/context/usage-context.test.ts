import { describe, expect, test } from 'bun:test';
import { TokenUsageManager } from '../../src/context/usage/manager.ts';
import type {
  HistoryEntry,
  RequestInfo,
} from '../../src/context/types.ts';
import type { ResponseUsage } from '../../src/model/provider/openai/types.ts';
import { buildRequest, requestInfo, textResponse } from './helpers.ts';

const tokenUsage = new TokenUsageManager();

function responseEntry(
  id: string,
  request: RequestInfo,
  usage: ResponseUsage | null,
): HistoryEntry {
  const response = textResponse(id);
  return {
    type: 'response',
    responseId: response.id,
    output: response.output,
    request,
    usage,
  };
}

const user = (content: string): HistoryEntry => ({
  type: 'user',
  message: { role: 'user', content },
});

describe('TokenUsageManager context estimates', () => {
  test('uses the latest compatible total and estimates later entries', () => {
    const request = requestInfo();
    const tail = user('tail');
    const params = buildRequest([]);
    const history = [
      responseEntry('baseline', request, {
        input_tokens: 80,
        output_tokens: 20,
        total_tokens: 100,
      }),
      tail,
    ];

    expect(tokenUsage.estimateContext({
      params,
      history,
      contextStart: 0,
      request,
    })).toBe(100 + tokenUsage.estimateEntries([tail]));
  });

  test('falls back to input and output tokens', () => {
    const request = requestInfo();
    const usage = {
      input_tokens: 30,
      output_tokens: 12,
    } as ResponseUsage;
    const params = buildRequest([]);

    expect(tokenUsage.estimateContext({
      params,
      history: [responseEntry('baseline', request, usage)],
      contextStart: 0,
      request,
    })).toBe(42);
  });

  test('skips incompatible responses and uses an older compatible baseline', () => {
    const request = requestInfo();
    const incompatible = responseEntry('middle', requestInfo({
      signature: 'other',
    }), {
      input_tokens: 100,
      output_tokens: 100,
      total_tokens: 200,
    });
    const tail = user('tail');
    const params = buildRequest([]);
    const history = [
      responseEntry('baseline', request, {
        input_tokens: 20,
        output_tokens: 10,
        total_tokens: 30,
      }),
      incompatible,
      tail,
    ];

    expect(tokenUsage.estimateContext({
      params,
      history,
      contextStart: 0,
      request,
    })).toBe(
      30
      + tokenUsage.estimateEntries([incompatible, tail]),
    );
  });

  test('falls back to the full request estimate for invalid usage', () => {
    const request = requestInfo();
    const usage = {
      input_tokens: 10,
      output_tokens: 5,
      total_tokens: -1,
    } as ResponseUsage;
    const params = buildRequest([{ role: 'user', content: 'current' }]);

    expect(tokenUsage.estimateContext({
      params,
      history: [responseEntry('invalid', request, usage)],
      contextStart: 0,
      request,
    })).toBe(tokenUsage.estimateInput(params));
  });

  test('does not calibrate without an endpoint', () => {
    const request = requestInfo();
    delete request.endpoint;
    const params = buildRequest([{ role: 'user', content: 'current' }]);

    expect(tokenUsage.estimateContext({
      params,
      history: [],
      contextStart: 0,
      request,
    })).toBe(tokenUsage.estimateInput(params));
  });

  test.each([
    ['extra input', requestInfo({ hasExtraInput: true })],
    ['different context start', requestInfo({ contextStart: 1 })],
  ])('does not calibrate with %s', (_name, request) => {
    const params = buildRequest([{ role: 'user', content: 'current' }]);
    expect(tokenUsage.estimateContext({
      params,
      history: [],
      contextStart: 0,
      request,
    })).toBe(tokenUsage.estimateInput(params));
  });
});
