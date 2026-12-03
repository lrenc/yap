import { Box, Text, useAnimation } from 'ink';
import { useTheme } from '@/cli/theme/index.ts';
import type { UserMessageStatus } from '@/cli/state/chat.ts';

const RUN_FRAMES = [
  '⠋', '⠙', '⠹', '⠸', '⠼',
  '⠴', '⠦', '⠧', '⠇', '⠏',
] as const;

export function User({
  content,
  status,
}: {
  content: string;
  status: UserMessageStatus;
}) {
  const theme = useTheme();
  return (
    <Box
      width='100%'
      backgroundColor={theme.colors.surface.userMessage}
      paddingX={1}
      paddingY={1}
      marginTop={1}
      marginBottom={1}
    >
      <Box alignItems='flex-start' flexDirection='row'>
        <Box width={2} flexShrink={0}>
          <StatusMark status={status} />
        </Box>
        <Box flexDirection='column' flexGrow={1} minWidth={0}>
          <Text color={theme.colors.text.primary} wrap='wrap'>
            {content}
          </Text>
        </Box>
      </Box>
    </Box>
  );
}

function StatusMark({ status }: { status: UserMessageStatus }) {
  const theme = useTheme();
  if (status === 'queued') {
    return (
      <Text color={theme.colors.text.muted}>
        ○
      </Text>
    );
  }
  if (status === 'blocked') {
    return (
      <Text color={theme.colors.feedback.warning}>
        !
      </Text>
    );
  }
  if (status === 'running') {
    return <RunningMark />;
  }
  if (status === 'completed') {
    return (
      <Text color={theme.colors.text.muted}>
        ✓
      </Text>
    );
  }
  if (status === 'failed') {
    return (
      <Text color={theme.colors.feedback.error}>
        ×
      </Text>
    );
  }
  return (
    <Text color={theme.colors.feedback.warning}>
      −
    </Text>
  );
}

function RunningMark() {
  const theme = useTheme();
  const { frame } = useAnimation({ interval: 80 });
  const mark = RUN_FRAMES[frame % RUN_FRAMES.length];
  return <Text color={theme.colors.role.activity}>{mark} </Text>;
}
