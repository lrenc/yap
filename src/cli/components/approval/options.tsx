import { Box, Text, useInput } from 'ink';
import { useTheme } from '@/cli/theme/index.ts';

export interface ApprovalOption {
  id: string;
  label: string;
  detail?: string;
  disabled?: boolean;
}

export default function ApprovalOptions({
  options,
  index,
  onIndexChange,
  onConfirm,
  onCompose,
}: {
  options: readonly ApprovalOption[];
  index: number;
  onIndexChange: (index: number) => void;
  onConfirm: (id: string) => void;
  onCompose: () => void;
}) {
  const theme = useTheme();
  const selected = options[index];

  useInput((_input, key) => {
    if (key.eventType === 'release') {
      return;
    }
    if (key.escape) {
      onCompose();
      return;
    }
    if (key.upArrow) {
      onIndexChange(Math.max(0, index - 1));
      return;
    }
    if (key.downArrow) {
      onIndexChange(Math.min(options.length - 1, index + 1));
      return;
    }
    if (key.return && selected && !selected.disabled) {
      onConfirm(selected.id);
    }
  });

  return (
    <Box flexDirection='column'>
      {options.map((option, position) => {
        const selected = position === index;
        const color = option.disabled
          ? theme.colors.text.muted
          : selected
            ? theme.colors.selection.active
            : theme.colors.selection.label;
        return (
          <Box key={option.id} height={1}>
            <Text color={color}>
              {selected ? '›' : ' '} {option.label}
            </Text>
            {option.detail ? (
              <Text color={theme.colors.text.muted}>
                {'  '}{option.detail}
              </Text>
            ) : null}
          </Box>
        );
      })}
    </Box>
  );
}
