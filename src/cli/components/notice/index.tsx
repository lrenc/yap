import { Box, Text } from 'ink';
import { useTheme } from '@/cli/theme/index.ts';

export interface NoticeItem {
  key: string;
  level: 'info' | 'warning' | 'error';
  message: string;
}

export default function Notice({
  items,
}: {
  items: readonly NoticeItem[];
}) {
  const theme = useTheme();
  return (
    <Box
      marginTop={1}
      paddingX={1}
      flexDirection='column'
      flexShrink={0}
    >
      {items.map(item => (
        <Text
          key={item.key}
          color={theme.colors.feedback[item.level]}
          wrap='wrap'
        >
          {item.message}
        </Text>
      ))}
    </Box>
  );
}
