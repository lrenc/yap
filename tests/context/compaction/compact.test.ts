import { describe, expect, test } from 'bun:test';
import { compact } from '@/context/compaction/compact.ts';
import { getCompactionBudget } from '@/context/compaction/budget.ts';
import { History } from '@/run/history.ts';
import { summaryMessages } from '@/context/messages.ts';
import { estimateInput } from '@/context/usage/estimates.ts';
import type {
  ResponsesClient,
  ResponseCreateParams,
  ResponsesResponse,
} from '@/model/api/responses/types.ts';
import type {
  AgentModel,
  ModelIdentity,
} from '@/model/types.ts';

const model: AgentModel = {
  id: 'test',
  name: 'Test',
  providerId: 'test',
  api: 'responses',
  client: undefined as never,
  contextWindow: 3_000,
  reasoningEfforts: ['none', 'low'],
  params: { max_output_tokens: 200 },
  compaction: {
    inputLimitRatio: 0.05,
    triggerRatio: 0.9,
    keepRecentMinRatio: 0.03,
    keepRecentTargetRatio: 0.05,
    summaryMaxTokens: 100,
    summaryReasoningEffort: 'low',
    safetyMarginTokens: 0,
  },
};
const source: ModelIdentity = {
  providerId: model.providerId,
  api: model.api,
  modelId: model.id,
};

function response(id: string, text: string): ResponsesResponse {
  return {
    id,
    status: 'completed',
    output: [{
      type: 'message',
      id: `${id}_message`,
      role: 'assistant',
      content: [{ type: 'output_text', text }],
    }],
  };
}

function toolResponse(id: string, callId: string): ResponsesResponse {
  return {
    id,
    status: 'completed',
    output: [{
      type: 'function_call',
      id: `${id}_call`,
      call_id: callId,
      name: 'read',
      arguments: '{}',
    }],
  };
}

describe('compact', () => {
  test('summarizes native history without tools or high reasoning', async () => {
    let summaryRequest: ResponseCreateParams | undefined;
    const client: ResponsesClient = {
      endpoint: 'https://example.test/responses',
      async create(params) {
        summaryRequest = structuredClone(params);
        return response('summary', 'brief continuation');
      },
      async stream() {
        throw new Error('not used');
      },
    };
    const history = new History();
    history.addUserMessage('old request');
    history.addResponse(
      response('old', 'a'.repeat(3_000)),
      source,
    );
    history.endTurn();
    history.addUserMessage('next');
    const params: ResponseCreateParams = {
      model: model.id,
      instructions: 'Be concise',
      input: history.toInput(source),
      tools: [{
        type: 'function',
        name: 'read',
        description: 'Read',
        parameters: { type: 'object' },
      }],
      max_output_tokens: model.params.max_output_tokens,
    };
    const budget = getCompactionBudget({
      contextWindow: model.contextWindow,
      maxOutputTokens: model.params.max_output_tokens,
      config: model.compaction,
    });

    const result = await compact({
      history,
      model: { ...model, client },
      budget,
      params,
      signal: new AbortController().signal,
    });

    expect(result).toEqual({ status: 'completed' });
    expect(history.contextStart).toBe(2);
    expect(summaryRequest).toMatchObject({
      model: 'test',
      max_output_tokens: 100,
      reasoning: { effort: 'low' },
    });
    expect(summaryRequest).not.toHaveProperty('tools');
    expect(typeof summaryRequest?.input).toBe('string');
    expect(summaryRequest?.input).toContain('<conversation>');
    expect(summaryRequest?.input).toContain('[User]: old request');
    expect(summaryRequest?.input).toContain('[Assistant]:');
    expect(summaryRequest?.input).toContain('a'.repeat(100));
    expect(history.toInput(source)).toMatchObject([
      { role: 'developer' },
      { role: 'user', content: 'brief continuation' },
      { role: 'user', content: 'next' },
    ]);
  });

  test('does not commit an oversized or failed summary', async () => {
    const client: ResponsesClient = {
      endpoint: 'https://example.test/responses',
      async create() {
        return response('summary', 'x'.repeat(1_000));
      },
      async stream() {
        throw new Error('not used');
      },
    };
    const history = new History();
    history.addUserMessage('old');
    history.addResponse(
      response('old', 'a'.repeat(3_000)),
      source,
    );
    history.endTurn();
    history.addUserMessage('next');
    const budget = getCompactionBudget({
      contextWindow: model.contextWindow,
      maxOutputTokens: model.params.max_output_tokens,
      config: model.compaction,
    });

    const result = await compact({
      history,
      model: { ...model, client },
      budget,
      params: {
        model: model.id,
        input: history.toInput(source),
      },
      signal: new AbortController().signal,
    });

    expect(result.status).toBe('error');
    expect(history.contextStart).toBe(0);
  });

  test('summarizes a split turn and preserves the exact request', async () => {
    const requests: ResponseCreateParams[] = [];
    const client: ResponsesClient = {
      endpoint: 'https://example.test/responses',
      async create(params) {
        requests.push(structuredClone(params));
        return response(`summary-${requests.length}`, `checkpoint ${requests.length}`);
      },
      async stream() {
        throw new Error('not used');
      },
    };
    const history = new History();
    history.addUserMessage('old request');
    history.addResponse(
      response('old', 'a'.repeat(1_600)),
      source,
    );
    history.endTurn();
    history.addUserMessage('read both files');
    history.addResponse(toolResponse('tool-1', 'call-1'), source);
    history.addTool({
      type: 'function_call',
      call_id: 'call-1',
      name: 'read',
      arguments: '{}',
    }, 'first result'.repeat(20));
    history.addResponse(toolResponse('tool-2', 'call-2'), source);
    history.addTool({
      type: 'function_call',
      call_id: 'call-2',
      name: 'read',
      arguments: '{}',
    }, 'second result'.repeat(20));
    const budget = getCompactionBudget({
      contextWindow: model.contextWindow,
      maxOutputTokens: model.params.max_output_tokens,
      config: model.compaction,
    });

    const result = await compact({
      history,
      model: { ...model, client },
      budget,
      params: {
        model: model.id,
        instructions: 'Be concise',
        input: history.toInput(source),
      },
      signal: new AbortController().signal,
    });

    expect(result).toEqual({ status: 'completed' });
    expect(requests).toHaveLength(2);
    expect(history.summary).toContain('## Current Request');
    expect(history.summary).toContain('read both files');
    expect(history.summary).toContain('checkpoint 1');
    expect(history.summary).toContain('checkpoint 2');
    expect(JSON.stringify(history.toInput(source))).toContain('call-2');

    history.addResponse(toolResponse('tool-3', 'call-3'), source);
    history.addTool({
      type: 'function_call',
      call_id: 'call-3',
      name: 'read',
      arguments: '{}',
    }, 'third result'.repeat(20));
    const second = await compact({
      history,
      model: { ...model, client },
      budget,
      params: {
        model: model.id,
        instructions: 'Be concise',
        input: history.toInput(source),
      },
      signal: new AbortController().signal,
    });

    expect(second).toEqual({ status: 'completed' });
    expect(requests).toHaveLength(3);
    expect(history.summary.match(/## Current Request/g)).toHaveLength(1);
    expect(history.summary).toContain('read both files');
  });

  test('rejects compacted input exactly at the trigger threshold', async () => {
    const summary = 'x'.repeat(300);
    const tools: ResponseCreateParams['tools'] = [{
      type: 'function',
      name: 'read',
      description: 'Read',
      parameters: { type: 'object' },
    }];
    const budget = getCompactionBudget({
      contextWindow: model.contextWindow,
      maxOutputTokens: model.params.max_output_tokens,
      config: model.compaction,
    });
    let content = '';
    let after = 0;
    for (let size = 1; size < budget.triggerAt * 4; size++) {
      content = 'n'.repeat(size);
      after = estimateInput({
        instructions: 'Be concise',
        input: [
          ...summaryMessages(summary),
          { role: 'user', content },
        ],
        tools,
      });
      if (after >= budget.triggerAt) {
        break;
      }
    }
    expect(after).toBe(budget.triggerAt);

    const history = new History();
    history.addUserMessage('old');
    history.addResponse(
      response('old', 'a'.repeat(3_000)),
      source,
    );
    history.endTurn();
    history.addUserMessage(content);
    const client: ResponsesClient = {
      endpoint: 'https://example.test/responses',
      async create() {
        return response('summary', summary);
      },
      async stream() {
        throw new Error('not used');
      },
    };

    const result = await compact({
      history,
      model: { ...model, client },
      budget,
      params: {
        model: model.id,
        instructions: 'Be concise',
        input: history.toInput(source),
        tools,
        max_output_tokens: model.params.max_output_tokens,
      },
      signal: new AbortController().signal,
    });

    expect(result.status).toBe('error');
    if (result.status === 'completed') {
      throw new Error('Compaction should not accept the trigger threshold');
    }
    expect(String(result.error)).toContain(
      'Compacted input must shrink and fit the budget',
    );
    expect(history.contextStart).toBe(0);
  });
});
