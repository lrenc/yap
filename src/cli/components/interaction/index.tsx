import { Box, Text, useWindowSize } from 'ink';
import Input from '@/cli/components/input/index.tsx';
import { useTheme } from '@/cli/theme/index.ts';
import type { DraftChangeReason } from '@/cli/types.ts';

interface InteractionProps {
  value: string;
  focus?: boolean;
  newOutput?: boolean;
  placeholder?: string;
  onChange?: (value: string, reason: DraftChangeReason) => void;
  onCopy?: () => void;
  onNavigate?: (direction: 'up' | 'down') => boolean;
  onEscape?: () => void;
  onSubmit?: (value: string) => void;
}

export default function Interaction({
  value,
  focus = true,
  newOutput = false,
  placeholder = 'Ask anything...',
  onChange,
  onCopy,
  onNavigate,
  onEscape,
  onSubmit,
}: InteractionProps) {
  const theme = useTheme();
  const { rows } = useWindowSize();
  const maxRows = Math.max(1, Math.min(8, rows - 8));

  return (
    <Box
      width='100%'
      backgroundColor={theme.colors.surface.composer}
      flexDirection='column'
      flexShrink={0}
    >
      <Box
        paddingX={1}
        paddingY={1}
        alignItems='flex-start'
        flexDirection='row'
      >
        <Box width={2} flexShrink={0}>
          <Text
            color={newOutput
              ? theme.colors.markdown.cursor
              : theme.colors.role.userPrompt}
          >
            {newOutput ? '↓ ' : '› '}
          </Text>
        </Box>
        <Box flexGrow={1} minWidth={0}>
          <Input
            value={value}
            disabled={!focus}
            maxRows={maxRows}
            placeholder={placeholder}
            {...(onChange ? { onChange } : {})}
            {...(onCopy ? { onCopy } : {})}
            {...(onNavigate ? { onNavigate } : {})}
            {...(onEscape ? { onEscape } : {})}
            {...(onSubmit ? { onSubmit } : {})}
          />
        </Box>
      </Box>
    </Box>
  );
}
