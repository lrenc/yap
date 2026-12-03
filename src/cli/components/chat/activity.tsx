import { Box, Text, useAnimation } from 'ink';
import { useTheme } from '@/cli/theme/index.ts';
import { OUTPUT_SPACING } from '@/cli/components/spacing.ts';
import { RunningTool } from './toolCall.tsx';
import type { ChatActivity } from '@/cli/state/chat.ts';

const FRAME_INTERVAL = 100;
const PULSE_SPEED = 320;
const MIN_MIX = 0.2;
const MAX_MIX = 0.85;

export function Activity({ activity }: { activity: ChatActivity }) {
  if (activity.type === 'tool') {
    return <RunningTool activity={activity} />;
  }
  return <TimedActivity activity={activity} />;
}

function TimedActivity({
  activity,
}: {
  activity: Extract<
    ChatActivity,
    { type: 'thinking' | 'compacting' }
  >;
}) {
  const theme = useTheme();
  useAnimation({ interval: FRAME_INTERVAL });
  const now = performance.now();
  const isThinking = activity.type === 'thinking';
  const label = isThinking ? 'Thinking...' : 'Compacting context...';
  const accent = isThinking
    ? theme.colors.markdown.cursor
    : theme.colors.markdown.subheading;
  const mix = MIN_MIX
    + (MAX_MIX - MIN_MIX) * ((Math.sin(now / PULSE_SPEED) + 1) / 2);
  const color = mixColor(theme.colors.role.activity, accent, mix);
  return (
    <Box {...OUTPUT_SPACING}>
      <Text color={color}>
        {label} {formatElapsed(now - activity.startedAt)}
      </Text>
    </Box>
  );
}

export function formatElapsed(value: number): string {
  const seconds = Math.max(0, Math.floor(value / 1_000));
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
  }
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`;
}

export function mixColor(
  from: string,
  to: string,
  weight: number,
): string {
  const left = parseHex(from);
  const right = parseHex(to);
  if (!left || !right) {
    return weight < 0.5 ? from : to;
  }
  const amount = Math.max(0, Math.min(1, weight));
  const values = left.map((value, index) => (
    Math.round(value + ((right[index] ?? value) - value) * amount)
  ));
  return `#${values
    .map(value => value.toString(16).padStart(2, '0'))
    .join('')}`;
}

function parseHex(value: string): [number, number, number] | null {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/iu.exec(value);
  if (!match) {
    return null;
  }
  return [
    Number.parseInt(match[1] ?? '', 16),
    Number.parseInt(match[2] ?? '', 16),
    Number.parseInt(match[3] ?? '', 16),
  ];
}
