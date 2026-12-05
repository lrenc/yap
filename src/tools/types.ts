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

export type ToolDiffLineKind = 'context' | 'added' | 'removed';

export interface ToolDiffLine {
  kind: ToolDiffLineKind;
  oldLine?: number;
  newLine?: number;
  text: string;
}

export interface ToolDiff {
  lines: readonly ToolDiffLine[];
  truncated: boolean;
}

export interface ToolDisplay {
  target?(args: unknown): string | undefined;
  facts?(input: ToolDisplayInput): readonly string[];
  diff?(input: ToolDisplayInput): ToolDiff | undefined;
  hideArgs?: readonly string[];
  hideDuration?: boolean;
}

export interface ToolRequirement {
  command: string;
  name?: string;
}

export interface ToolApprovalRequest {
  title: string;
  detail?: string;
}

export type ToolApprovalHandler = (
  request: ToolApprovalRequest,
  signal: AbortSignal,
) => Promise<boolean>;

export interface ToolExecutionContext {
  onDurationStart?(): void;
  onDurationEnd?(durationMs: number): void;
}

export interface Tool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  requirements?: readonly ToolRequirement[];
  display?: ToolDisplay;
  execute(
    args: unknown,
    signal: AbortSignal,
    context?: ToolExecutionContext,
  ): Promise<string | ToolResult>;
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
    context: ToolExecutionContext,
  ): Promise<string | ToolResult>;
}
