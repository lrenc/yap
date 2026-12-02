import { useState } from 'react';
import { Box, Text, useInput } from 'ink';
import type { Model } from '../../../model/types.ts';
import type { ApiKeyStatus } from '../../../settings/types.ts';
import useLock from '../../hooks/useLock.ts';
import { useTheme } from '../../theme/index.ts';
import Input from '../input/index.tsx';
import List from './list.tsx';
import Panel, { Status } from './panel.tsx';

type Field = 'key' | 'effort';
type View = 'fields' | 'key' | 'effort' | 'clear';

interface ConfigProps {
  model: Model;
  reasoningEffort: string;
  customReasoningEffort: boolean;
  status: ApiKeyStatus;
  onSaveApiKey: (key: string) => Promise<void>;
  onClearApiKey: () => Promise<void>;
  onSaveReasoningEffort: (effort: string | undefined) => Promise<void>;
  onClose: () => void;
}

export default function ConfigPanel({
  model,
  reasoningEffort,
  customReasoningEffort,
  status,
  onSaveApiKey,
  onClearApiKey,
  onSaveReasoningEffort,
  onClose,
}: ConfigProps) {
  const theme = useTheme();
  const [view, setView] = useState<View>('fields');
  const [field, setField] = useState<Field>('key');
  const [option, setOption] = useState(0);
  const [value, setValue] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const saveLock = useLock();
  const efforts = ['default', ...model.reasoningEfforts];
  const configured = status === 'configured';
  const readError = status === 'error'
    ? 'Cannot read API Key status.'
    : undefined;
  const apiError = errors.key ?? readError;
  const effortError = errors.effort;

  const save = async (target: Field, work: () => Promise<void>) => {
    setErrors(current => ({
      ...current,
      [target]: undefined,
    }));
    const saved = await saveLock.run(work, cause => {
      setErrors(current => ({
        ...current,
        [target]: cause instanceof Error
          ? cause.message
          : 'Cannot save setting',
      }));
    });
    if (saved) {
      onClose();
    }
  };

  const openEffort = () => {
    setOption(customReasoningEffort
      ? Math.max(0, efforts.indexOf(reasoningEffort))
      : 0);
    setView('effort');
  };

  useInput((input, key) => {
    if (saveLock.locked) {
      return;
    }
    if (view === 'fields') {
      if (key.escape) {
        onClose();
        return;
      }
      if (key.upArrow) {
        setField('key');
        return;
      }
      if (key.downArrow) {
        setField('effort');
        return;
      }
      if (input === 'c' && field === 'key' && configured) {
        setView('clear');
        return;
      }
      if (key.return && field === 'key') {
        setValue('');
        setView('key');
        return;
      }
      if (key.return) {
        openEffort();
      }
      return;
    }
    if (view === 'effort') {
      if (key.escape) {
        setField('effort');
        setView('fields');
        return;
      }
      if (key.upArrow) {
        setOption(current => Math.max(0, current - 1));
        return;
      }
      if (key.downArrow) {
        setOption(current => Math.min(efforts.length - 1, current + 1));
        return;
      }
      if (key.return) {
        const choice = efforts[option];
        if (choice) {
          void save('effort', () => (
            onSaveReasoningEffort(
              choice === 'default' ? undefined : choice,
            )
          ));
        }
      }
      return;
    }
    if (view === 'clear') {
      if (key.escape) {
        setField('key');
        setView('fields');
      } else if (key.return) {
        void save('key', onClearApiKey);
      }
    }
  }, {
    isActive: view !== 'key' && !saveLock.locked,
  });

  let footer: string;
  if (view === 'fields') {
    footer = '↑/↓ move · Enter edit · c clear key';
  } else if (view === 'key') {
    footer = 'Enter save · Esc cancel';
  } else if (view === 'effort') {
    footer = '↑/↓ move · Enter save · Esc back';
  } else {
    footer = 'Enter confirm · Esc cancel';
  }

  const keyDetail = status === 'configured'
    ? 'configured'
    : 'not configured';

  return (
    <Panel footer={footer}>
      {view === 'fields' ? (
        <Box flexDirection='column'>
          <List
            index={field === 'key' ? 0 : 1}
            items={[
              {
                id: 'key',
                label: 'API Key',
                detail: keyDetail,
              },
              {
                id: 'effort',
                label: 'Reasoning Effort',
                detail: customReasoningEffort
                  ? reasoningEffort
                  : 'default',
              },
            ]}
          />
          {apiError ? (
            <Text color={theme.colors.feedback.error}>
              API Key: {apiError}
            </Text>
          ) : null}
          {effortError ? (
            <Text color={theme.colors.feedback.error}>
              Reasoning Effort: {effortError}
            </Text>
          ) : null}
        </Box>
      ) : null}

      {view === 'key' ? (
        <Box flexDirection='column'>
          <Text>API Key for {model.name}</Text>
          <Input
            prefix='⚷ '
            prefixWidth={2}
            prefixColor={theme.colors.role.userPrompt}
            paddingX={1}
            paddingY={1}
            marginTop={1}
            value={value}
            disabled={saveLock.locked}
            maxRows={1}
            onChange={setValue}
            onEscape={() => {
              setField('key');
              setView('fields');
            }}
            onSubmit={text => void save('key', () => onSaveApiKey(text))}
            placeholder='Enter API Key'
            multiline={false}
            clearOnSubmit={false}
          />
          <Status busy={saveLock.locked} error={apiError ?? null} />
        </Box>
      ) : null}

      {view === 'effort' ? (
        <Box flexDirection='column'>
          <List
            index={option}
            items={efforts.map(item => ({
              id: item,
              label: item,
              checked: item === 'default'
                ? !customReasoningEffort
                : customReasoningEffort && item === reasoningEffort,
            }))}
          />
          <Status busy={saveLock.locked} error={effortError ?? null} />
        </Box>
      ) : null}

      {view === 'clear' ? (
        <>
          <Text color={theme.colors.feedback.warning}>
            Clear the stored API Key? Press Enter to confirm.
          </Text>
          {apiError ? (
            <Text color={theme.colors.feedback.error}>{apiError}</Text>
          ) : null}
        </>
      ) : null}
    </Panel>
  );
}
