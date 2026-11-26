import type { ResponsesAdapter } from './types.ts';

export const adapter: ResponsesAdapter = {
  encodeRequest: params => params,
  normalizeResponse: value => value,
  normalizeEvent: value => value,
};
