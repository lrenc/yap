import { describe, expect, test } from 'bun:test';
import {
  serializeSummaryInput,
  summarize,
} from '@/context/compaction/summary.ts';
import type {
  ResponseCreateParams,
  ResponseInputItem,
} from '@/model/api/responses/types.ts';
import type { AgentModel } from '@/model/types.ts';

const model: AgentModel = {
  id: 'test',
  name: 'Test',
  providerId: 'test',
  api: 'responses',
  client: undefined as never,
  contextWindow: 2_000,
  reasoningEfforts: ['none'],
  params: { max_output_tokens: 100 },
  compaction: {
    inputLimitRatio: 0.05,
    triggerRatio: 0.9,
    keepRecentMinRatio: 0.03,
    keepRecentTargetRatio: 0.05,
    summaryMaxTokens: 100,
    safetyMarginTokens: 0,
  },
};

describe('summary serialization', () => {
  test('serializes visible conversation records in order', () => {
    const items: ResponseInputItem[] = [
      { role: 'user', content: 'inspect the project' },
      {
        type: 'reasoning',
        id: 'reasoning',
        summary: [{ type: 'summary_text', text: 'private reasoning' }],
      },
      {
        type: 'function_call',
        call_id: 'call-1',
        name: 'read',
        arguments: '{"path":"src/index.ts"}',
      },
      {
        type: 'function_call_output',
        call_id: 'call-1',
        output: 'export const value = 1;',
      },
      {
        type: 'message',
        id: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'The file is small.' }],
      },
    ];

    expect(serializeSummaryInput(items)).toBe([
      '[User]: inspect the project',
      '[Assistant tool call call_id=call-1]: '
        + 'read {"path":"src/index.ts"}',
      '[Tool result call_id=call-1]: export const value = 1;',
      '[Assistant]: The file is small.',
    ].join('\n\n'));
  });

  test('truncates oversized tool results', () => {
    const output = 'x'.repeat(2_500);
    const text = serializeSummaryInput([{
      type: 'function_call_output',
      call_id: 'call-1',
      output,
    }]);

    expect(text).toContain('x'.repeat(2_000));
    expect(text).toContain('500 more characters truncated');
    expect(text).not.toContain(output);
  });

  test('wraps conversation and previous summary as tagged text', async () => {
    let request: ResponseCreateParams | undefined;
    await summarize({
      client: {
        endpoint: 'https://example.test/responses',
        async create(params) {
          request = structuredClone(params);
          return {
            id: 'summary',
            status: 'completed',
            output: [{
              type: 'message',
              id: 'summary-message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'checkpoint' }],
            }],
          };
        },
        async stream() {
          throw new Error('not used');
        },
      },
      model,
      prefix: [{ role: 'user', content: 'new work' }],
      previousSummary: 'older checkpoint',
      maxSummaryTokens: 100,
      safetyMarginTokens: 0,
      signal: new AbortController().signal,
    });

    expect(typeof request?.input).toBe('string');
    expect(request?.input).toContain(
      '<conversation>\n[User]: new work\n</conversation>',
    );
    expect(request?.input).toContain(
      '<previous-summary>\nolder checkpoint\n</previous-summary>',
    );
  });
});
