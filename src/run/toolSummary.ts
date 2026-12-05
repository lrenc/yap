import type { FunctionCall } from '@/model/api/responses/types.ts';
import { limitDiffLine } from '@/tools/internal/diff.ts';
import type {
  Tool,
  ToolDiff,
  ToolDiffLine,
} from '@/tools/types.ts';
import type { ToolArg, ToolSummary } from './types.ts';

const TARGET_KEYS = [
  'path',
  'command',
  'query',
  'url',
  'file',
  'pattern',
] as const;
const SECRET_KEYS = /(?:api[-_]?key|authorization|password|secret|token)/iu;
const MAX_ARGS = 3;
const MAX_ARG_LENGTH = 80;
const MAX_TARGET_LENGTH = 512;
const MAX_FACT_LENGTH = 80;

export function captureToolSummary({
  tool,
  call,
  details,
  output = '',
}: {
  tool?: Tool | undefined;
  call: FunctionCall;
  details?: unknown;
  output?: string;
}): ToolSummary {
  const args = parseArguments(call.arguments);
  const selectedTarget = selectTarget(tool, args);
  const values = summarizeArgs(
    args,
    new Set(tool?.display?.hideArgs ?? []),
  );
  const input = {
    args,
    details,
    output,
  };
  const facts = summarizeFacts(tool, input);
  const diff = summarizeDiff(tool, input);
  return {
    ...(selectedTarget === undefined ? {} : { target: selectedTarget }),
    args: values.args,
    facts,
    bytes: Buffer.byteLength(output, 'utf8'),
    ...(diff === undefined ? {} : { diff }),
    ...(tool?.display?.hideDuration === true
      ? { hideDuration: true }
      : {}),
  };
}

function parseArguments(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function selectTarget(
  tool: Tool | undefined,
  args: unknown,
): string | undefined {
  if (tool?.display?.target) {
    try {
      const value = tool.display.target(args);
      if (typeof value === 'string' && value.trim()) {
        return truncate(value, MAX_TARGET_LENGTH);
      }
    } catch {
      // Fall back to standard argument detection.
    }
  }
  if (!isRecord(args)) {
    return;
  }
  for (const key of TARGET_KEYS) {
    const value = args[key];
    if (typeof value === 'string' && value.trim()) {
      return truncate(value, MAX_TARGET_LENGTH);
    }
  }
  return;
}

function summarizeArgs(
  args: unknown,
  hidden: ReadonlySet<string>,
): { args: ToolArg[] } {
  if (!isRecord(args)) {
    return { args: [] };
  }
  const values: ToolArg[] = [];
  for (const [key, value] of Object.entries(args)) {
    if (
      TARGET_KEYS.some(targetKey => targetKey === key)
      || hidden.has(key)
      || value === null
      || value === undefined
    ) {
      continue;
    }
    const text = SECRET_KEYS.test(key)
      ? '[redacted]'
      : formatValue(value);
    if (!text) {
      continue;
    }
    values.push({
      key,
      value: truncate(text, MAX_ARG_LENGTH),
    });
    if (values.length === MAX_ARGS) {
      break;
    }
  }
  return { args: values };
}

function summarizeFacts(
  tool: Tool | undefined,
  input: {
    args: unknown;
    details: unknown;
    output: string;
  },
): string[] {
  if (tool?.display?.facts) {
    try {
      const values = tool.display.facts(input);
      return values
        .filter(value => typeof value === 'string' && value.trim())
        .slice(0, MAX_ARGS)
        .map(value => truncate(value, MAX_FACT_LENGTH));
    } catch {
      return [];
    }
  }
  return [];
}

function summarizeDiff(
  tool: Tool | undefined,
  input: {
    args: unknown;
    details: unknown;
    output: string;
  },
): ToolDiff | undefined {
  if (!tool?.display?.diff) {
    return;
  }
  try {
    const diff = tool.display.diff(input);
    if (!diff || !Array.isArray(diff.lines)) {
      return;
    }
    let truncated = diff.truncated;
    const lines: ToolDiffLine[] = diff.lines
      .slice(0, 20)
      .map(line => {
        const display = limitDiffLine(line.text);
        truncated ||= display.truncated;
        return {
          kind: line.kind,
          ...(line.oldLine === undefined ? {} : { oldLine: line.oldLine }),
          ...(line.newLine === undefined ? {} : { newLine: line.newLine }),
          text: display.text,
        };
      });
    if (lines.length === 0) {
      return;
    }
    return {
      lines,
      truncated: truncated || diff.lines.length > lines.length,
    };
  } catch {
    return;
  }
}

function formatValue(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return normalize(value);
  }
  if (
    typeof value === 'number'
    || typeof value === 'boolean'
    || typeof value === 'bigint'
  ) {
    return String(value);
  }
  if (Array.isArray(value) || isRecord(value)) {
    try {
      return normalize(JSON.stringify(value));
    } catch {
      return;
    }
  }
  return;
}

function normalize(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function truncate(value: string, length: number): string {
  const text = normalize(value);
  return text.length > length
    ? `${text.slice(0, length - 3)}...`
    : text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object'
    && value !== null
    && !Array.isArray(value);
}
