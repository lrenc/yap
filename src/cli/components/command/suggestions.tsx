import { Text } from 'ink';
import { isCommandPrefix } from '@/app/commands.ts';
import { useTheme } from '@/cli/theme/index.ts';
import List from './list.tsx';
import Panel from './panel.tsx';
import type { Command } from '@/app/commands.ts';

const max = 5;

interface SuggestionsProps {
  value: string;
  matches: readonly Command[];
  index: number;
}

export default function Suggestions({
  value,
  matches,
  index,
}: SuggestionsProps) {
  const theme = useTheme();
  if (!isCommandPrefix(value)) {
    return null;
  }
  const found = matches.slice(0, max);
  return (
    <Panel height={max}>
      {found.length > 0 ? (
        <List
          items={found.map(command => ({
            id: command.name,
            label: command.name,
            detail: command.text,
          }))}
          index={index}
        />
      ) : (
        <Text color={theme.colors.text.muted}>
          No matching commands
        </Text>
      )}
    </Panel>
  );
}
