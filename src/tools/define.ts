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
    async execute(args, signal) {
      signal.throwIfAborted();
      const parsed = await parameters.parseAsync(args);
      signal.throwIfAborted();
      return definition.execute(parsed, signal);
    },
  };
}
