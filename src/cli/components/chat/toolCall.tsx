import { useEffect, useState } from 'react';
import { Box, Text } from 'ink';
import { OUTPUT_SPACING } from '@/cli/components/spacing.ts';
import { useTheme } from '@/cli/theme/index.ts';
import type {
  ChatActivity,
  ChatEntry,
  ToolStatus,
} from '@/cli/state/chat.ts';
import { sanitizeText } from '@/cli/sanitize.ts';
import type { ToolDiff } from '@/tools/types.ts';
import { formatDuration } from '@/utils/duration.ts';

type ToolItem = Extract<ChatEntry, { type: 'tool' }>;
type ToolActivity = Extract<ChatActivity, { type: 'tool' }>;

export interface ToolDetailPart {
  text: string;
  color?: string;
}

export function ToolCall({ item }: { item: ToolItem }) {
  const theme = useTheme();
  const facts = [
    ...item.view.args.map(arg => `${arg.key}=${arg.value}`),
    ...item.view.facts,
  ];
  if (item.view.bytes > 0 && item.view.diff === undefined) {
    facts.push(formatBytes(item.view.bytes));
  }
  if (
    item.view.durationMs !== undefined
    && item.view.hideDuration !== true
  ) {
    facts.push(formatDuration(item.view.durationMs));
  }
  return (
    <ToolLayout
      name={item.name}
      target={item.view.target}
      status={item.status}
      statusColor={statusColor(item.status, theme.colors)}
      details={formatToolDetails(facts, theme.colors)}
      preview={item.view.preview}
      diff={item.view.diff}
    />
  );
}

export function RunningTool({ activity }: { activity: ToolActivity }) {
  const theme = useTheme();
  const showDuration = activity.hideDuration !== true;
  const running = showDuration && activity.durationMs === undefined;
  const elapsed = useElapsed(activity.startedAt, running);
  const duration = activity.durationMs ?? elapsed;
  const details = [
    ...activity.args.map(arg => `${arg.key}=${arg.value}`),
    ...(showDuration ? [formatDuration(duration)] : []),
  ].join(' · ');
  return (
    <ToolLayout
      name={activity.name}
      target={activity.target}
      status='running'
      statusColor={theme.colors.role.activity}
      details={details}
    />
  );
}

function ToolLayout({
  name,
  target,
  status,
  statusColor,
  details,
  preview,
  diff,
}: {
  name: string;
  target?: string | undefined;
  status: ToolStatus | 'running';
  statusColor: string;
  details?: string | readonly ToolDetailPart[] | undefined;
  preview?: string | undefined;
  diff?: ToolDiff | undefined;
}) {
  const theme = useTheme();
  return (
    <Box
      {...OUTPUT_SPACING}
      flexDirection='column'
    >
      <Text wrap='wrap'>
        <Text bold color={statusColor}>
          {sanitizeText(name)}
        </Text>
        {target ? (
          <Text color={theme.colors.text.secondary}>
            {' '}{sanitizeText(target)}
          </Text>
        ) : null}
      </Text>
      {preview && status !== 'running' ? (
        <Text
          color={status === 'error'
            ? theme.colors.feedback.error
            : theme.colors.feedback.warning}
          wrap='wrap'
        >
          {sanitizeText(preview, true)}
        </Text>
      ) : null}
      {details ? (
        <Text color={theme.colors.text.muted} wrap='truncate-end'>
          {typeof details === 'string'
            ? sanitizeText(details)
            : details.map((part, index) => (
              <Text
                key={index}
                {...(part.color === undefined ? {} : { color: part.color })}
              >
                {sanitizeText(part.text)}
              </Text>
            ))}
        </Text>
      ) : null}
      {diff && status !== 'running' ? <Diff diff={diff} /> : null}
    </Box>
  );
}

export function formatToolDetails(
  facts: readonly string[],
  colors: ReturnType<typeof useTheme>['colors'],
): ToolDetailPart[] {
  const parts: ToolDetailPart[] = [];
  for (const [index, fact] of facts.entries()) {
    if (index > 0) {
      parts.push({ text: ' · ' });
    }
    const lines = /^\+(\d+) -(\d+)$/u.exec(fact);
    if (lines) {
      parts.push(
        { text: `+${lines[1]}`, color: colors.role.path },
        { text: ' ' },
        { text: `-${lines[2]}`, color: colors.feedback.error },
      );
    } else {
      parts.push({ text: fact });
    }
  }
  return parts;
}

function Diff({ diff }: { diff: ToolDiff }) {
  const theme = useTheme();
  const width = Math.max(1, ...diff.lines.map(line => String(
    line.kind === 'removed'
      ? line.oldLine ?? ''
      : line.newLine ?? line.oldLine ?? '',
  ).length));
  return (
    <Box flexDirection='column' marginTop={1}>
      {diff.lines.map((line, index) => {
        const number = line.kind === 'removed'
          ? line.oldLine
          : line.newLine ?? line.oldLine;
        const marker = line.kind === 'added'
          ? '+'
          : line.kind === 'removed'
            ? '-'
            : ' ';
        const color = line.kind === 'added'
          ? theme.colors.role.path
          : line.kind === 'removed'
            ? theme.colors.feedback.error
            : theme.colors.text.muted;
        return (
          <Text key={index} wrap='truncate-end'>
            <Text color={theme.colors.text.muted}>
              {String(number ?? '').padStart(width)}
            </Text>
            <Text color={color}>
              {' '}{marker} {sanitizeText(line.text)}
            </Text>
          </Text>
        );
      })}
      {diff.truncated ? (
        <Text color={theme.colors.text.muted}>  ... diff truncated</Text>
      ) : null}
    </Box>
  );
}

function statusColor(
  status: ToolStatus | 'running',
  colors: ReturnType<typeof useTheme>['colors'],
): string {
  if (status === 'running') {
    return colors.role.activity;
  }
  if (status === 'error') {
    return colors.feedback.error;
  }
  if (status === 'skipped') {
    return colors.feedback.warning;
  }
  return colors.role.path;
}

function useElapsed(startedAt: number, enabled = true): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!enabled) {
      return;
    }
    setNow(performance.now());
    const timer = setInterval(() => {
      setNow(performance.now());
    }, 250);
    timer.unref();
    return () => {
      clearInterval(timer);
    };
  }, [enabled, startedAt]);
  return Math.max(0, now - startedAt);
}

function formatBytes(value: number): string {
  if (value < 1_024) {
    return `${value} B`;
  }
  if (value < 1_024 * 1_024) {
    return `${(value / 1_024).toFixed(1)} KB`;
  }
  return `${(value / (1_024 * 1_024)).toFixed(1)} MB`;
}
