import type { ReactNode } from 'react';
import { Box, Text } from 'ink';
import { useTheme } from '../../theme/index.ts';

export const PANEL_CHROME_ROWS = 3;

interface PanelProps {
  footer?: string;
  height?: number;
  children: ReactNode;
}

export default function Panel({ footer, height, children }: PanelProps) {
  const theme = useTheme();
  return (
    <Box
      flexDirection='column'
      marginTop={1}
      paddingX={1}
      flexShrink={0}
      height={height}
    >
      <Box flexDirection='column'>
        {children}
      </Box>
      {footer ? (
        <Box marginTop={1}>
          <Text color={theme.colors.text.muted}>{footer}</Text>
        </Box>
      ) : null}
    </Box>
  );
}

export function Status({
  busy,
  error,
}: {
  busy: boolean;
  error: string | null;
}) {
  const theme = useTheme();
  return (
    <>
      {busy ? (
        <Text color={theme.colors.text.muted}>Saving...</Text>
      ) : null}
      {error ? (
        <Text color={theme.colors.feedback.error}>{error}</Text>
      ) : null}
    </>
  );
}
