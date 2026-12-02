import { expect, test } from 'bun:test';
import { DEFAULT_PROMPT } from '@/prompt/default.ts';

test('provides a non-empty default Prompt', () => {
  expect(DEFAULT_PROMPT).toContain('terminal AI assistant');
  expect(DEFAULT_PROMPT.trim()).toBe(DEFAULT_PROMPT);
});
