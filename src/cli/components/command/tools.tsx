import { useState } from 'react';
import { useInput } from 'ink';
import type { Tool } from '../../../tools/index.ts';
import useLock from '../../hooks/useLock.ts';
import List from './list.tsx';
import Panel, { Status } from './panel.tsx';

interface ToolsProps {
  tools: readonly Tool[];
  disabled: readonly string[];
  unavailable?: readonly string[];
  maxRows?: number;
  onToggle: (name: string, enabled: boolean) => Promise<void>;
  onClose: () => void;
}

export default function ToolsPanel({
  tools,
  disabled,
  unavailable = [],
  maxRows,
  onToggle,
  onClose,
}: ToolsProps) {
  const disabledSet = new Set(disabled);
  const unavailableSet = new Set(unavailable);
  const [index, setIndex] = useState(() => Math.max(
    0,
    nextAvailable(tools, unavailableSet, -1, 1),
  ));
  const [error, setError] = useState<string | null>(null);
  const saveLock = useLock();

  const toggle = async () => {
    const tool = tools[index];
    if (!tool) {
      return;
    }
    if (unavailableSet.has(tool.name)) {
      return;
    }
    const enabled = !disabledSet.has(tool.name);
    setError(null);
    await saveLock.run(
      () => onToggle(tool.name, !enabled),
      cause => setError(
        cause instanceof Error ? cause.message : 'Cannot update tool',
      ),
    );
  };

  useInput((input, key) => {
    if (saveLock.locked) {
      return;
    }
    if (key.escape) {
      onClose();
      return;
    }
    if (key.upArrow) {
      setIndex(value => nextAvailable(
        tools,
        unavailableSet,
        value,
        -1,
      ));
      return;
    }
    if (key.downArrow) {
      setIndex(value => nextAvailable(
        tools,
        unavailableSet,
        value,
        1,
      ));
      return;
    }
    if (key.return || input === ' ') {
      void toggle();
    }
  });

  return (
    <Panel footer='↑/↓ move · Enter toggle · Esc close'>
      <List
        index={index}
        maxRows={maxRows}
        items={tools.map(tool => {
          const unavailable = unavailableSet.has(tool.name);
          const enabled = !disabledSet.has(tool.name) && !unavailable;
          return {
            id: tool.name,
            label: tool.name,
            checked: enabled,
            disabled: unavailable,
          };
        })}
      />
      <Status busy={saveLock.locked} error={error} />
    </Panel>
  );
}

function nextAvailable(
  tools: readonly Tool[],
  unavailable: ReadonlySet<string>,
  start: number,
  direction: -1 | 1,
): number {
  for (
    let index = start + direction;
    index >= 0 && index < tools.length;
    index += direction
  ) {
    const tool = tools[index];
    if (tool && !unavailable.has(tool.name)) {
      return index;
    }
  }
  return Math.max(0, Math.min(start, tools.length - 1));
}
