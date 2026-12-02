import { useEffect, useState } from 'react';
import { Box, Text } from 'ink';
import { OUTPUT_SPACING } from '../spacing.ts';
import { useTheme } from '../../theme/index.ts';
import type {
  ChatActivity,
  ChatEntry,
  ToolStatus,
} from '../../state/chat.ts';

type ToolItem = Extract<ChatEntry, { type: 'tool' }>;
type ToolActivity = Extract<ChatActivity, { type: 'tool' }>;

export function ToolCall({ item }: { item: ToolItem }) {
  const theme = useTheme();
  const facts = [
    ...item.view.args.map(arg => `${arg.key}=${arg.value}`),
    ...item.view.facts,
  ];
  if (item.view.bytes > 0) {
    facts.push(formatBytes(item.view.bytes));
  }
  if (item.view.durationMs !== undefined) {
    facts.push(formatDuration(item.view.durationMs));
  }
  return (
    <ToolLayout
      name={item.name}
      target={item.view.target}
      status={item.status}
      statusColor={statusColor(item.status, theme.colors)}
      details={facts.join(' · ')}
      preview={item.view.preview}
    />
  );
}

export function RunningTool({ activity }: { activity: ToolActivity }) {
  const theme = useTheme();
  const elapsed = useElapsed(activity.startedAt);
  const details = [
    ...activity.args.map(arg => `${arg.key}=${arg.value}`),
    formatDuration(elapsed),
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
}: {
  name: string;
  target?: string | undefined;
  status: ToolStatus | 'running';
  statusColor: string;
  details?: string | undefined;
  preview?: string | undefined;
}) {
  const theme = useTheme();
  return (
    <Box
      {...OUTPUT_SPACING}
      marginBottom={1}
      flexDirection='column'
    >
      <Text wrap='truncate-end'>
        <Text bold color={statusColor}>{name}</Text>
        {target ? (
          <Text color={theme.colors.text.secondary}> {target}</Text>
        ) : null}
      </Text>
      {preview && status !== 'running' ? (
        <Text
          color={status === 'error'
            ? theme.colors.feedback.error
            : theme.colors.feedback.warning}
          wrap='wrap'
        >
          {preview}
        </Text>
      ) : null}
      {details ? (
        <Text color={theme.colors.text.muted} wrap='truncate-end'>
          {details}
        </Text>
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

function useElapsed(startedAt: number): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    setNow(performance.now());
    const timer = setInterval(() => {
      setNow(performance.now());
    }, 250);
    timer.unref();
    return () => {
      clearInterval(timer);
    };
  }, [startedAt]);
  return Math.max(0, now - startedAt);
}

function formatDuration(value: number): string {
  if (value < 1_000) {
    return `${Math.round(value)} ms`;
  }
  if (value < 10_000) {
    return `${(value / 1_000).toFixed(1)}s`;
  }
  return `${Math.round(value / 1_000)}s`;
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
