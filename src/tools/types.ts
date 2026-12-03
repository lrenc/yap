import type { z } from 'zod';

export interface ToolResult {
  output: string;
  details?: unknown;
  isError?: boolean;
}

export interface ToolDisplayInput {
  args: unknown;
  details: unknown;
  output: string;
}

export interface ToolDisplay {
  target?(args: unknown): string | undefined;
  facts?(input: ToolDisplayInput): readonly string[];
}

export interface ToolRequirement {
  command: string;
  name?: string;
}

export interface Tool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  requirements?: readonly ToolRequirement[];
  display?: ToolDisplay;
  execute(args: unknown, signal: AbortSignal): Promise<string | ToolResult>;
}

export interface ToolDefinition<T extends z.ZodObject> {
  name: string;
  description: string;
  parameters: T;
  defaults?: Partial<z.input<T>>;
  requirements?: readonly ToolRequirement[];
  display?: ToolDisplay;
  execute(
    args: z.output<T>,
    signal: AbortSignal,
  ): Promise<string | ToolResult>;
}
