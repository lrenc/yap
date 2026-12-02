import { Text } from 'ink';
import type { Command } from '../../../app/commands.ts';
import { useTheme } from '../../theme/index.ts';
import List from './list.tsx';
import Panel from './panel.tsx';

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
  if (
    !value.startsWith('/')
    || value.startsWith('//')
    || /\s/u.test(value)
  ) {
    return null;
  }
  const found = matches.slice(0, max);
  return (
    <Panel height={max}>
      {found.length > 0 ? (
        <List
          labelWidth={12}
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
