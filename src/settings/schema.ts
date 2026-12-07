import { z } from 'zod';
import { isValidName } from '@/prompt/validate.ts';

const reasoningEffortSchema = z.string().min(1);
const entry = z.looseObject({
  reasoningEffort: reasoningEffortSchema.optional(),
});

export const toolNameSchema = z.string().trim().min(1);

export const promptNameSchema = z.string().refine(isValidName, {
  message: 'Invalid prompt name',
});

export const apiKeySchema = z.string().trim().min(1);

export const configSchema = z.strictObject({
  version: z.literal(1).default(1),
  activeModelId: z.string().optional(),
  modelSettings: z.record(z.string(), entry).default({}),
  activePrompt: promptNameSchema.nullable().optional(),
  disabledTools: z.array(toolNameSchema)
    .default([])
    .transform(items => [...new Set(items)].sort()),
});

export const secretSchema = z.strictObject({
  version: z.literal(1).default(1),
  providers: z.record(z.string(), z.strictObject({
    apiKey: apiKeySchema,
  })).default({}),
});

export type Config = z.infer<typeof configSchema>;
export type Secret = z.infer<typeof secretSchema>;
