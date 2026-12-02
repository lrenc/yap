import { adapter } from '../api/responses/adapter.ts';
import type { Provider } from '../types.ts';

export const deepseek: Provider = {
  id: 'deepseek',
  name: 'DeepSeek',
  baseURL: 'https://api.deepseek.com',
  api: 'responses',
  adapter,
};
