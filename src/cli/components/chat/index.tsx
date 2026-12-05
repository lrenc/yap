import { memo } from 'react';
import { Box, Text } from 'ink';
import { MarkdownMessage } from '@/cli/components/markdown/index.tsx';
import { User } from './user.tsx';
import { Activity } from './activity.tsx';
import { ToolCall } from './toolCall.tsx';
import { OUTPUT_SPACING } from '@/cli/components/spacing.ts';
import { useTheme } from '@/cli/theme/index.ts';
import type {
  ChatEntry,
  ChatState,
} from '@/cli/state/chat.ts';

export function Chat({
  chat,
  hideActivity = false,
}: {
  chat: ChatState;
  hideActivity?: boolean;
}) {
  const theme = useTheme();
  const activity = hideActivity ? null : chat.activity;
  if (!chat.active && !activity) {
    return null;
  }
  return (
    <Box flexDirection='column' rowGap={1}>
      {chat.active ? (
        <MarkdownMessage
          key={chat.active.id}
          messageId={chat.active.id}
          source={chat.active.text}
          streaming
          color={chat.active.refusal
            ? theme.colors.role.refusal
            : undefined}
        />
      ) : null}
      {activity ? (
        <Activity activity={activity} />
      ) : null}
    </Box>
  );
}

export const ChatEntryView = memo(function ChatEntryView({
  item,
}: {
  item: ChatEntry;
}) {
  const theme = useTheme();
  if (item.type === 'user') {
    return (
      <User content={item.content} status={item.status} />
    );
  }
  if (item.type === 'assistant') {
    return (
      <MarkdownMessage
        messageId={item.id}
        source={item.content}
        color={item.refusal ? theme.colors.role.refusal : undefined}
      />
    );
  }
  if (item.type === 'tool') {
    return <ToolCall item={item} />;
  }
  if (item.type === 'notice') {
    return (
      <Box
        {...OUTPUT_SPACING}
      >
        <Text color={theme.colors.feedback[item.level]} wrap='wrap'>
          {item.message}
        </Text>
      </Box>
    );
  }
  return null;
});

export function QueuedMessages({
  messages,
  blocked,
}: {
  messages: readonly { id: number; content: string }[];
  blocked: boolean;
}) {
  if (messages.length === 0) {
    return null;
  }
  return (
    <Box flexDirection='column' rowGap={1}>
      {messages.map(message => (
        <User
          key={message.id}
          content={message.content}
          status={blocked ? 'blocked' : 'queued'}
        />
      ))}
    </Box>
  );
}

export const Transcript = memo(function Transcript({
  items,
}: {
  items: readonly ChatEntry[];
}) {
  if (items.length === 0) {
    return null;
  }
  return (
    <Box flexDirection='column' rowGap={1}>
      {items.map(item => (
        <ChatEntryView key={item.id} item={item} />
      ))}
    </Box>
  );
});

export { Activity } from './activity.tsx';
export { ToolCall } from './toolCall.tsx';
export { User } from './user.tsx';
