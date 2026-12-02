import { useState } from 'react';
import { useInput } from 'ink';
import type { Model } from '../../../model/types.ts';
import useLock from '../../hooks/useLock.ts';
import List from './list.tsx';
import Panel, { Status } from './panel.tsx';

interface ModelProps {
  models: readonly Model[];
  current: string;
  onSave: (id: string) => Promise<void>;
  onClose: () => void;
}

export default function ModelPanel({
  models,
  current,
  onSave,
  onClose,
}: ModelProps) {
  const start = Math.max(0, models.findIndex(model => model.id === current));
  const [index, setIndex] = useState(start);
  const [error, setError] = useState<string | null>(null);
  const saveLock = useLock();

  const save = async () => {
    const model = models[index];
    if (!model) {
      return;
    }
    setError(null);
    const saved = await saveLock.run(
      () => onSave(model.id),
      cause => setError(
        cause instanceof Error ? cause.message : 'Cannot save model',
      ),
    );
    if (saved) {
      onClose();
    }
  };

  useInput((_input, key) => {
    if (saveLock.locked) {
      return;
    }
    if (key.escape) {
      onClose();
      return;
    }
    if (key.upArrow) {
      setIndex(value => Math.max(0, value - 1));
      return;
    }
    if (key.downArrow) {
      setIndex(value => Math.min(models.length - 1, value + 1));
      return;
    }
    if (key.return) {
      void save();
    }
  });

  return (
    <Panel footer='↑/↓ move · Enter select'>
      <List
        index={index}
        items={models.map(model => ({
          id: model.id,
          label: model.name,
          checked: model.id === current,
        }))}
      />
      <Status busy={saveLock.locked} error={error} />
    </Panel>
  );
}
