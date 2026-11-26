import type { Provider } from './types.ts';
import { deepseek } from './providers/deepseek.ts';
import { zhipu } from './providers/zhipu.ts';

export const providers: readonly Provider[] = [
  deepseek,
  zhipu,
];
