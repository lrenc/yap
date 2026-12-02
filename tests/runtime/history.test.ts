import { describe, expect, test } from 'bun:test';
import { History } from '@/run/history.ts';
import { captureRequest } from '@/run/request.ts';
import type { RequestInfo } from '@/run/types.ts';
import type {
  ResponsesResponse,
  ResponseUsage,
} from '@/model/api/responses/types.ts';
import type { ModelIdentity } from '@/model/types.ts';

const source: ModelIdentity = {
  providerId: 'test',
  api: 'responses',
  modelId: 'test-model',
};

const request: RequestInfo = {
  model: 'test-model',
  endpoint: 'https://example.test/responses',
  signature: 'request-signature',
  contextStart: 0,
  hasExtraInput: false,
};

const usage: ResponseUsage = {
  input_tokens: 120,
  output_tokens: 30,
  total_tokens: 150,
};

function response(): ResponsesResponse {
  return {
    id: 'response_1',
    status: 'completed',
    usage,
    output: [{
      type: 'message',
      id: 'message_1',
      role: 'assistant',
      content: [{
        type: 'output_text',
        text: 'done',
      }],
    }],
  };
}

describe('History metadata', () => {
  test('preserves the exact active turn request until the turn ends', () => {
    const history = new History();
    history.addUserMessage('read the tests');
    history.addUserMessage('then fix the failure');

    expect(history.turnRequest).toBe(
      'read the tests\n\nthen fix the failure',
    );

    history.endTurn();

    expect(history.turnRequest).toBe('');
  });

  test('stores response usage and request metadata', () => {
    const history = new History();
    history.addResponse(response(), source, request);

    expect(history.getHistory()).toEqual([{
      type: 'response',
      source,
      output: response().output,
      usage,
      request,
    }]);
  });

  test('keeps metadata out of the model input', () => {
    const history = new History();
    history.addResponse(response(), source, request);

    expect(history.toInput(source)).toEqual(response().output);
  });

  test('returns defensive history snapshots', () => {
    const history = new History();
    history.addResponse(response(), source, request);

    const snapshot = history.getHistory();
    snapshot[0] = { type: 'user', content: 'changed' };

    expect(history.getHistory()[0]?.type).toBe('response');
  });

  test('captures stable request metadata without request input', () => {
    const first = captureRequest({
      model: 'test-model',
      input: 'first input',
      instructions: 'Be concise',
    }, {
      endpoint: request.endpoint,
      contextStart: 0,
      hasExtraInput: false,
    });
    const second = captureRequest({
      model: 'test-model',
      input: 'second input',
      instructions: 'Be concise',
    }, {
      endpoint: request.endpoint,
      contextStart: 0,
      hasExtraInput: false,
    });

    expect(first.request.signature).toHaveLength(64);
    expect(first.request.signature).toBe(second.request.signature);
    expect(first.request).not.toHaveProperty('input');
  });
});
