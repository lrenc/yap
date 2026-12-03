import { adapter } from '@/model/api/responses/adapter.ts';
import type { Provider } from '@/model/types.ts';

export const deepseek: Provider = {
  id: 'deepseek',
  name: 'DeepSeek',
  baseURL: 'https://api.deepseek.com',
  api: 'responses',
  adapter,
};
