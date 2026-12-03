import { useEffect, useState } from 'react';
import { Box, Text } from 'ink';
import { useTheme } from '@/cli/theme/index.ts';

interface Item {
  id: string;
  label: string;
  detail?: string;
  checked?: boolean;
  disabled?: boolean;
}

interface ListProps {
  index: number;
  items: readonly Item[];
  labelWidth?: number;
  maxRows?: number | undefined;
}

export default function List({
  index,
  items,
  labelWidth,
  maxRows,
}: ListProps) {
  const theme = useTheme();
  const [start, setStart] = useState(0);
  const rows = Math.min(
    items.length,
    Math.max(1, maxRows ?? items.length)
  );
  const maxStart = Math.max(0, items.length - rows);
  const active = Math.min(
    Math.max(0, index),
    Math.max(0, items.length - 1)
  );
  let next = Math.min(start, maxStart);
  if (active < start) {
    next = active;
  } else if (active >= start + rows) {
    next = Math.min(active - rows + 1, maxStart);
  }

  useEffect(() => {
    if (next !== start) {
      setStart(next);
    }
  }, [next, start]);

  return (
    <Box flexDirection='column'>
      {items.slice(start, start + rows).map((item, offset) => {
        const position = start + offset;
        const selected = position === index && item.disabled !== true;
        let labelColor = theme.colors.selection.label;
        if (item.disabled === true) {
          labelColor = theme.colors.text.muted;
        } else if (selected) {
          labelColor = theme.colors.selection.active;
        }
        let checkColor = theme.colors.selection.label;
        if (item.disabled === true) {
          checkColor = theme.colors.text.muted;
        } else if (selected) {
          checkColor = theme.colors.selection.checked;
        }
        const label = (
          <Text color={labelColor}>
            {selected ? '›' : ' '} {item.label}
          </Text>
        );
        return (
          <Box key={item.id} height={1} flexShrink={0}>
            {labelWidth === undefined ? label : (
              <Box width={labelWidth} flexShrink={0}>
                {label}
              </Box>
            )}
            {item.detail ? (
              <Text color={item.disabled === true
                ? theme.colors.text.muted
                : theme.colors.selection.detail}
              >
                {'  '}{item.detail}
              </Text>
            ) : null}
            {item.checked === true ? (
              <Text color={checkColor}>
                {'  ✓'}
              </Text>
            ) : null}
          </Box>
        );
      })}
    </Box>
  );
}
