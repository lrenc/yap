import { useEffect, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import {
  isValidContent,
  isValidName,
} from '@/prompt/check.ts';
import useLock from '@/cli/hooks/useLock.ts';
import { useTheme } from '@/cli/theme/index.ts';
import Input from '@/cli/components/input/index.tsx';
import List from './list.tsx';
import Panel, { Status } from './panel.tsx';

interface Prompts {
  list: () => Promise<string[]>;
  read: (name: string) => Promise<string | undefined>;
  create: (name: string, text: string) => Promise<void>;
  update: (name: string, text: string) => Promise<void>;
}

interface PromptProps {
  current: string | null;
  maxRows?: number;
  prompts: Prompts;
  onSelect: (name: string | null) => Promise<void>;
  onDelete: (name: string) => Promise<void>;
  onClose: () => void;
}

type View =
  | { type: 'list' }
  | { type: 'name'; value: string }
  | {
    type: 'edit';
    name: string;
    value: string;
    create: boolean;
  }
  | { type: 'delete'; name: string };

export default function PromptPanel({
  current,
  maxRows,
  prompts,
  onSelect,
  onDelete,
  onClose,
}: PromptProps) {
  const theme = useTheme();
  const [view, setView] = useState<View>({ type: 'list' });
  const [names, setNames] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const actionLock = useLock();
  const entries = ['default', ...names];
  const extraRows = (loading ? 1 : 0)
    + (actionLock.locked ? 1 : 0)
    + (error === null ? 0 : 1);
  const listRows = maxRows === undefined
    ? undefined
    : Math.max(1, maxRows - extraRows);

  const refresh = async () => {
    const next = await prompts.list();
    setNames(next);
    return next;
  };

  useEffect(() => {
    let active = true;
    void prompts.list()
      .then(next => {
        if (active) {
          setNames(next);
        }
      })
      .catch(cause => {
        if (active) {
          setError(cause instanceof Error
            ? cause.message
            : 'Cannot list prompts'
          );
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [prompts]);

  const work = async (task: () => Promise<void>) => {
    setError(null);
    return actionLock.run(
      task,
      cause => setError(
        cause instanceof Error
          ? cause.message
          : 'Prompt operation failed',
      ),
    );
  };

  const select = (name: string) => {
    void work(async () => {
      await onSelect(name === 'default' ? null : name);
      onClose();
    });
  };

  const edit = (name: string) => {
    void work(async () => {
      const text = await prompts.read(name);
      if (text === undefined) {
        throw new Error(`Prompt not found: ${name}`);
      }
      setView({
        type: 'edit',
        name,
        value: text,
        create: false,
      });
    });
  };

  const save = (edit: Extract<View, { type: 'edit' }>) => {
    if (!isValidContent(edit.value)) {
      setError('Prompt must not be empty');
      return;
    }
    void work(async () => {
      if (edit.create) {
        await prompts.create(edit.name, edit.value);
      } else {
        await prompts.update(edit.name, edit.value);
      }
      await refresh();
      onClose();
    });
  };

  const remove = (name: string) => {
    void work(async () => {
      await onDelete(name);
      await refresh();
      setIndex(0);
      onClose();
    });
  };

  useInput((input, key) => {
    if (loading || actionLock.locked) {
      return;
    }
    if (view.type === 'delete') {
      if (key.escape) {
        setView({ type: 'list' });
      } else if (key.return) {
        remove(view.name);
      }
      return;
    }
    if (view.type !== 'list') {
      return;
    }
    const selected = entries[index];
    if (key.escape) {
      onClose();
      return;
    }
    if (key.upArrow) {
      setIndex(value => Math.max(0, value - 1));
      return;
    }
    if (key.downArrow) {
      setIndex(value => Math.min(entries.length - 1, value + 1));
      return;
    }
    if (key.return && selected) {
      select(selected);
      return;
    }
    if (input === 'a') {
      setError(null);
      setView({ type: 'name', value: '' });
      return;
    }
    if (input === 'e' && selected && selected !== 'default') {
      edit(selected);
      return;
    }
    if (input === 'd' && selected && selected !== 'default') {
      setError(null);
      setView({ type: 'delete', name: selected });
    }
  }, {
    isActive: view.type === 'list' || view.type === 'delete',
  });

  let footer: string;
  if (view.type === 'list') {
    footer = '↑/↓ move · a add · e edit · d delete';
  } else if (view.type === 'name') {
    footer = 'Enter continue · Esc back';
  } else if (view.type === 'edit') {
    footer = 'Shift+Enter newline · Enter save · Esc cancel';
  } else {
    footer = 'Enter confirm delete · Esc cancel';
  }

  return (
    <Panel footer={footer}>
      {view.type === 'list' ? (
        <Box flexDirection='column'>
          {loading ? (
            <Text color={theme.colors.text.muted}>Loading Prompts...</Text>
          ) : null}
          <List
            index={index}
            items={entries.map(name => ({
              id: name,
              label: name,
              checked: (current ?? 'default') === name,
            }))}
            maxRows={listRows}
          />
        </Box>
      ) : null}
      {view.type === 'name' ? (
        <Box flexDirection='column'>
          <Text>New Prompt name</Text>
          <Text color={theme.colors.text.muted}>
            Up to 16 characters; no whitespace; must be a valid file name.
          </Text>
          <Input
            prefix='› '
            prefixWidth={2}
            prefixColor={theme.colors.role.userPrompt}
            paddingX={1}
            paddingY={1}
            marginTop={1}
            value={view.value}
            onChange={value => setView({ type: 'name', value })}
            onEscape={() => setView({ type: 'list' })}
            onSubmit={name => {
              if (!isValidName(name)) {
                setError('Invalid prompt name');
                return;
              }
              setError(null);
              setView({
                type: 'edit',
                name,
                value: '',
                create: true,
              });
            }}
            placeholder='concise'
            maxRows={1}
            multiline={false}
            clearOnSubmit={false}
          />
        </Box>
      ) : null}
      {view.type === 'edit' ? (
        <Box flexDirection='column'>
          <Text>
            {view.create ? 'New Prompt' : 'Edit Prompt'} · {view.name}
          </Text>
          <Input
            prefix='› '
            prefixWidth={2}
            prefixColor={theme.colors.role.userPrompt}
            paddingX={1}
            paddingY={1}
            marginTop={1}
            value={view.value}
            onChange={value => setView({ ...view, value })}
            onEscape={() => setView({ type: 'list' })}
            onSubmit={() => save(view)}
            placeholder='Prompt instructions'
            disabled={actionLock.locked}
            maxRows={10}
            clearOnSubmit={false}
          />
        </Box>
      ) : null}
      {view.type === 'delete' ? (
        <Text color={theme.colors.feedback.warning}>
          Delete “{view.name}”
          {current === view.name ? ' and restore the default Prompt' : ''}?
        </Text>
      ) : null}
      <Status busy={actionLock.locked} error={error} />
    </Panel>
  );
}
