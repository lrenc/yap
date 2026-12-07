import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { EventEmitter } from 'node:events';
import {
  Box,
  Text,
  useBoxMetrics,
  useStdout,
  useWindowSize,
  type DOMElement,
} from 'ink';
import { homedir } from 'node:os';
import { sep } from 'node:path';
import { App } from '@/app/app.ts';
import { isCommandPrefix, match } from '@/app/commands.ts';
import { defaultEffort } from '@/model/params.ts';
import { copyToClipboard } from './clipboard.ts';
import {
  ConfigPanel,
  ModelPanel,
  PromptPanel,
  ToolsPanel,
} from './components/command/index.ts';
import { PANEL_CHROME_ROWS } from './components/command/panel.tsx';
import Suggestions from './components/command/suggestions.tsx';
import {
  Chat,
  QueuedMessages,
  Transcript,
} from './components/chat/index.tsx';
import Approval from './components/approval/index.tsx';
import ApprovalOptions from './components/approval/options.tsx';
import Interaction from './components/interaction/index.tsx';
import Notice, { type NoticeItem } from './components/notice/index.tsx';
import { Scroller } from './components/scroller/index.tsx';
import StartUp from './components/startup/index.tsx';
import useApp from './hooks/useApp.ts';
import type { MouseEvent } from './input/mouse.ts';
import { TextSelection } from './selection.ts';
import { useTheme } from './theme/index.ts';
import type { DraftChangeReason } from './types.ts';

const maxFooter = 16;
const emptyDisabledTools: ReadonlySet<string> = new Set();
const approvalDecisions = [
  {
    id: 'allow',
    label: 'Allow command execution',
    approved: true,
  },
  {
    id: 'deny',
    label: 'Deny command execution',
    approved: false,
  },
] as const;

interface ApprovalUiState {
  id: number;
  reviewed: boolean;
  selection: number;
  composing: boolean;
}

function initialApprovalUi(id: number): ApprovalUiState {
  return {
    id,
    reviewed: false,
    selection: 0,
    composing: false,
  };
}

function formatTokens(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}K`;
  }
  return `${value}`;
}

interface TerminalProps {
  app?: App;
  copyText?: (text: string) => Promise<void>;
  selection?: TextSelection;
  wheelEvents?: EventEmitter | undefined;
}

function displayPath(path: string): string {
  const home = homedir();
  if (path === home) {
    return '~';
  }
  if (path.startsWith(`${home}${sep}`)) {
    return `~${path.slice(home.length)}`;
  }
  return path;
}

export default function Terminal({
  app: supplied,
  copyText,
  selection: suppliedSelection,
  wheelEvents,
}: TerminalProps = {}) {
  const theme = useTheme();
  const [app] = useState(() => supplied ?? new App());
  const [selection] = useState(() => (
    suppliedSelection ?? new TextSelection()
  ));
  const ownsApp = supplied === undefined;
  const [draft, setDraft] = useState('');
  const [index, setIndex] = useState(0);
  const [hasNewOutput, setHasNewOutput] = useState(false);
  const [approvalUi, setApprovalUi] = useState(() => initialApprovalUi(0));
  const interactionRef = useRef<DOMElement>(null);
  const interaction = useBoxMetrics(interactionRef);
  const { stdout } = useStdout();
  const ui = useApp(app);
  const approvalId = ui.approval?.id ?? 0;
  const currentApprovalUi = approvalUi.id === approvalId
    ? approvalUi
    : initialApprovalUi(approvalId);
  const approvalReviewed = currentApprovalUi.reviewed;
  const approvalSelection = currentApprovalUi.selection;
  const approvalComposing = currentApprovalUi.composing;
  const state = ui.settings;
  const commands = match(draft);
  const showingSuggestions = ui.panel === null
    && ui.approval === null
    && isCommandPrefix(draft);
  const active = Math.min(
    index,
    Math.max(0, commands.length - 1),
  );
  const { rows } = useWindowSize();
  const liveRows = Math.max(1, rows);
  const footerRows = Math.max(1, Math.min(maxFooter, liveRows - 4));
  const approvalRows = Math.max(1, Math.min(10, liveRows - 12));
  const panelRows = Math.max(
    1,
    footerRows - PANEL_CHROME_ROWS - (state ? 2 : 0),
  );
  const prompt = useMemo(() => ({
    list: () => app.listPrompts(),
    read: (name: string) => app.readPrompt(name),
    create: (name: string, text: string) => app.createPrompt(name, text),
    update: (name: string, text: string) => app.updatePrompt(name, text),
  }), [app]);
  const key = state?.apiKeyStatuses[state.model.providerId];
  const contextWindow = state?.model.contextWindow ?? 0;
  const contextPercent = contextWindow > 0
    ? ui.context.tokens / contextWindow * 100
    : 0;

  const updateApprovalUi = useCallback((
    change: (state: ApprovalUiState) => ApprovalUiState,
  ): void => {
    const id = approvalId;
    setApprovalUi(current => {
      if (current.id > id) {
        return current;
      }
      const base = current.id === id ? current : initialApprovalUi(id);
      return change(base);
    });
  }, [approvalId]);

  const setApprovalReviewed = useCallback((reviewed: boolean): void => {
    updateApprovalUi(current => ({ ...current, reviewed }));
  }, [updateApprovalUi]);

  useEffect(() => {
    if (!ui.approval || approvalComposing) {
      return;
    }
    stdout.write('\x1b[?25l');
    return () => {
      stdout.write('\x1b[?25h');
    };
  }, [approvalComposing, stdout, ui.approval]);

  useEffect(() => {
    if (!ownsApp) {
      return;
    }
    return () => {
      void app.cleanup();
    };
  }, [app, ownsApp]);

  useEffect(() => {
    if (!wheelEvents) {
      return;
    }
    const onMouse = (event: MouseEvent): void => {
      selection.handleMouse(event);
    };
    wheelEvents.on('mouse', onMouse);
    return () => {
      wheelEvents.off('mouse', onMouse);
    };
  }, [selection, wheelEvents]);

  useEffect(() => {
    selection.setBlockedRows(interaction.hasMeasured && draft.length === 0
      ? [{
          start: interaction.top,
          end: interaction.top + interaction.height,
        }]
      : []);
  }, [
    interaction.hasMeasured,
    interaction.height,
    interaction.top,
    selection,
    draft,
  ]);

  useEffect(() => {
    const copy = copyText ?? copyToClipboard;
    return selection.onCopy(text => {
      void copy(text).catch(() => {});
    });
  }, [copyText, selection]);

  const inputNotices: NoticeItem[] = ui.feedback.map(item => ({
    key: `feedback:${item.id}`,
    level: item.level,
    message: item.message,
  }));
  if (key === 'missing') {
    inputNotices.push({
      key: 'key',
      level: 'warning',
      message: 'API key is not configured. Run /config to set it.',
    });
  }
  if (ui.blocked && ui.blocked.type !== 'missingApiKey') {
    inputNotices.push({
      key: `blocked:${ui.blocked.type}:${ui.blocked.message}`,
      level: 'warning',
      message: ui.blocked.message,
    });
  }
  const change = (value: string, reason: DraftChangeReason) => {
    setDraft(value);
    if (reason === 'input') {
      setIndex(0);
    }
  };

  const move = (direction: 'up' | 'down'): boolean => {
    if (ui.panel || commands.length === 0) {
      return false;
    }
    setIndex(current => {
      if (direction === 'up') {
        return Math.max(0, current - 1);
      }
      return Math.min(commands.length - 1, current + 1);
    });
    return true;
  };

  const submit = (value: string) => {
    const found = match(value);
    const command = found[Math.min(active, found.length - 1)];
    app.submit(command?.name ?? value);
  };

  const options = approvalDecisions.map(decision => ({
    id: decision.id,
    label: decision.label,
    ...(decision.approved && !approvalReviewed
      ? {
          detail: 'scroll to end to enable',
          disabled: true,
        }
      : {}),
  }));

  const panel = () => {
    if (ui.panel?.type === 'model') {
      return (
        <ModelPanel
          models={app.models}
          current={state?.model.id ?? app.models[0]?.id ?? ''}
          onSave={id => app.setModel(id)}
          onClose={() => app.close()}
        />
      );
    }
    if (ui.panel?.type === 'config') {
      if (!state) {
        return null;
      }
      return (
        <ConfigPanel
          model={state.model}
          reasoningEffort={state.reasoningEffort}
          status={key ?? 'missing'}
          onSaveApiKey={value => app.setApiKey(
            state.model.providerId,
            value,
          )}
          onClearApiKey={() => app.clearApiKey(
            state.model.providerId,
          )}
          onSaveReasoningEffort={effort => app.setReasoningEffort(
            state.model.id,
            effort,
          )}
          onClose={() => app.close()}
        />
      );
    }
    if (ui.panel?.type === 'prompt') {
      return (
        <PromptPanel
          current={state?.prompt ?? null}
          maxRows={panelRows}
          prompts={prompt}
          onSelect={name => app.setActivePrompt(name ?? undefined)}
          onDelete={name => app.deletePrompt(name)}
          onClose={() => app.close()}
        />
      );
    }
    if (ui.panel?.type === 'tools') {
      return (
        <ToolsPanel
          tools={app.tools}
          disabled={state?.disabledTools ?? emptyDisabledTools}
          unavailable={app.unavailableTools}
          maxRows={panelRows}
          onToggle={(name, enabled) => app.setToolEnabled(name, enabled)}
          onClose={() => app.close()}
        />
      );
    }
    return null;
  };

  return (
    <Box
      height={liveRows}
      flexDirection='column'
      overflow='hidden'
      rowGap={1}
    >
      <Scroller
        onNewOutputChange={setHasNewOutput}
        scrollActive={ui.panel === null && ui.approval === null}
        wheelEvents={wheelEvents}
      >
        <StartUp warning={ui.toolWarning} />
        <Box flexDirection='column' rowGap={1}>
          <Transcript items={ui.chat.completed} />
          <Chat chat={ui.chat} hideActivity={ui.approval !== null} />
          <QueuedMessages
            messages={ui.queuedMessages}
            blocked={ui.blocked !== null}
          />
        </Box>
      </Scroller>
      {ui.approval ? (
        <Box
          flexShrink={0}
          flexDirection='column'
        >
          <Approval
            key={ui.approval.id}
            request={ui.approval}
            cwd={displayPath(app.cwd)}
            maxRows={approvalRows}
            wheelEvents={wheelEvents}
            canApprove={approvalReviewed}
            onReviewStateChange={setApprovalReviewed}
          />
        </Box>
      ) : null}
      {inputNotices.length > 0 ? (
        <Notice items={inputNotices} />
      ) : null}
      <Box
        ref={interactionRef}
        flexDirection='column'
        flexShrink={0}
      >
        <Box flexShrink={0}>
          <Interaction
            value={draft}
            focus={
              ui.panel === null
              && (ui.approval === null || approvalComposing)
            }
            showInput={ui.approval === null || approvalComposing}
            newOutput={hasNewOutput && ui.panel === null}
            placeholder={
              ui.ready ? 'Ask anything...' : 'Loading configuration...'
            }
            onChange={change}
            onCopy={() => selection.copyActive()}
            onNavigate={move}
            onEscape={() => {
              if (ui.approval && approvalComposing) {
                updateApprovalUi(current => ({
                  ...current,
                  composing: false,
                }));
                return;
              }
              app.cancel();
            }}
            onSubmit={value => {
              submit(value);
              if (ui.approval) {
                updateApprovalUi(current => ({
                  ...current,
                  composing: false,
                }));
              }
            }}
          >
            {ui.approval && !approvalComposing ? (
              <ApprovalOptions
                options={options}
                index={approvalSelection}
                onIndexChange={selection => updateApprovalUi(current => ({
                  ...current,
                  selection,
                }))}
                onCompose={() => updateApprovalUi(current => ({
                  ...current,
                  composing: true,
                }))}
                onConfirm={id => {
                  const decision = approvalDecisions.find(
                    item => item.id === id,
                  );
                  if (decision) {
                    app.respondToApproval(
                      ui.approval?.id ?? -1,
                      decision.approved,
                    );
                  }
                }}
              />
            ) : null}
          </Interaction>
        </Box>
        <Box
          maxHeight={footerRows}
          flexDirection='column'
          overflow='hidden'
        >
          {state ? (
            <>
              <Box paddingX={1}>
                <Text color={theme.colors.text.muted} wrap='truncate-end'>
                  <Text color={theme.colors.role.agent}>
                    {[
                      ...(state.prompt ? [state.prompt] : []),
                      state.model.name,
                      state.reasoningEffort ?? defaultEffort(state.model),
                    ].join(' · ')}
                  </Text>
                  <Text color={theme.colors.text.muted}> · </Text>
                  <Text color={theme.colors.role.path}>
                    {displayPath(app.cwd)}
                  </Text>
                </Text>
              </Box>
              <Box
                paddingX={1}
                marginBottom={showingSuggestions ? 0 : 1}
              >
                <Text color={theme.colors.text.muted} wrap='truncate-end'>
                  Context{' '}
                  <Text color={theme.colors.text.secondary}>
                    {contextPercent.toFixed(1)}%
                  </Text>
                  {' · '}
                  {formatTokens(ui.context.tokens)}
                  {' / '}
                  {formatTokens(contextWindow)} tokens
                  {ui.context.compactions > 0 ? (
                    <>
                      {' · '}
                      Compactions{' '}
                      <Text color={theme.colors.text.secondary}>
                        {ui.context.compactions}
                      </Text>
                    </>
                  ) : null}
                </Text>
              </Box>
            </>
          ) : null}
          {panel()}
          {showingSuggestions ? (
            <Suggestions
              value={draft}
              matches={commands}
              index={active}
            />
          ) : null}
        </Box>
      </Box>
    </Box>
  );
}
