import { memo } from 'react';
import { Box, Text, useWindowSize } from 'ink';
import info from '@package.json' with { type: 'json' };
import {
  isAppleTerminal,
  isDumbTerminal,
  isMacOS,
  isWindows,
} from '@/utils/env.ts';
import { useTheme } from '@/cli/theme/index.ts';
import Logo from '@/cli/components/logo/index.tsx';

const version = `v${info.version}`;

function getTerminals() {
  if (isMacOS()) {
    return 'iTerm2 or Ghostty';
  }
  if (isWindows()) {
    return 'Windows Terminal or WezTerm';
  }
  return 'GNOME Terminal or Kitty';
}

export default memo(({ warning }: { warning?: string | null }) => {
  const theme = useTheme();
  const { columns } = useWindowSize();
  const isLimited = isAppleTerminal() || isDumbTerminal();
  const showLogo = columns >= 16 + version.length && !isLimited;

  return (
    <Box paddingX={1} paddingTop={1} flexDirection='column' rowGap={1}>
      <Box columnGap={2}>
        <Box flexShrink={0}>
          {showLogo ? <Logo /> : <Text bold>YAP</Text>}
        </Box>
        <Box flexDirection='column' flexGrow={1} minWidth={0}>
          <Text wrap='truncate-end'>
            {showLogo && <Text bold>YAP </Text>}
            <Text dimColor>{version}</Text>
          </Text>
          <Text dimColor wrap='truncate-end'>
            / commands · Enter send · Drag text to copy · Ctrl+C exit
          </Text>
        </Box>
      </Box>
      {isLimited && (
        <Text color={theme.colors.feedback.warning} wrap='wrap'>
          For a better experience, use a recommended terminal:
          {' '}{getTerminals()}
        </Text>
      )}
      {warning ? (
        <Text color={theme.colors.feedback.warning} wrap='wrap'>
          {warning}
        </Text>
      ) : null}
    </Box>
  );
});
