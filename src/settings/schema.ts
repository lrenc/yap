import { z } from 'zod';

const entry = z.looseObject({
  reasoningEffort: z.string().optional(),
});

export const configSchema = z.strictObject({
  version: z.literal(1).default(1),
  activeModelId: z.string().optional(),
  modelSettings: z.record(z.string(), entry).default({}),
  activePrompt: z.string().nullable().optional(),
  disabledTools: z.array(z.string().min(1)).default([]),
});

export const secretSchema = z.strictObject({
  version: z.literal(1).default(1),
  providers: z.record(z.string(), z.strictObject({
    apiKey: z.string().default(''),
  })).default({}),
});

export type Config = z.infer<typeof configSchema>;
export type Secret = z.infer<typeof secretSchema>;
