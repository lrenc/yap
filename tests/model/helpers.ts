import type { ResponsesClient } from '../../src/model/api/responses/types.ts';
import type { AgentModel } from '../../src/model/types.ts';

const client: ResponsesClient = {
  endpoint: 'https://example.test/v1/responses',
  async create() {
    throw new Error('create is not used');
  },
  async stream() {
    throw new Error('stream is not used');
  },
};

export function testModel(
  overrides: Partial<AgentModel> = {},
): AgentModel {
  return {
    id: 'test-model',
    providerId: 'test-provider',
    api: 'responses',
    client,
    contextWindow: 128_000,
    reasoningEfforts: [],
    params: {
      max_output_tokens: 1_024,
    },
    ...overrides,
  };
}
