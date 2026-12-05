import { z } from 'zod';
import type { Tool, ToolDefinition } from './types.ts';

/**
 * 将带 Zod 参数定义的工具转换为可执行工具
 */
export function defineTool<T extends z.ZodObject>(
  definition: ToolDefinition<T>,
): Tool {
  const {
    name,
    description,
    parameters,
    defaults,
    requirements,
    display,
  } = definition;

  return {
    name,
    description,
    parameters: z.toJSONSchema(parameters, { io: 'input' }),
    ...(requirements === undefined
      ? {}
      : { requirements: [...requirements] }),
    ...(display === undefined ? {} : { display }),
    async execute(args, signal, context = {}) {
      signal.throwIfAborted();
      const parsed = await parameters.parseAsync(
        withDefaults(args, parameters, defaults),
      );
      signal.throwIfAborted();
      return definition.execute(parsed, signal, context);
    },
  };
}

function withDefaults(
  args: unknown,
  parameters: z.ZodObject,
  defaults: Record<string, unknown> | undefined,
): unknown {
  if (
    defaults === undefined
    || typeof args !== 'object'
    || args === null
    || Array.isArray(args)
  ) {
    return args;
  }
  const input = {
    ...defaults,
    ...args,
  };
  for (const key of Object.keys(defaults)) {
    if (
      input[key] === 'null'
      && defaults[key] === null
      && !schemaAcceptsStringNull(parameters.shape[key])
    ) {
      input[key] = null;
    }
  }
  return input;
}

function schemaAcceptsStringNull(schema: z.ZodType | undefined): boolean {
  if (schema === undefined) {
    return true;
  }
  try {
    return schema.safeParse('null').success;
  } catch {
    return true;
  }
}
