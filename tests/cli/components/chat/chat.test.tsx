import { afterEach, describe, expect, test } from 'bun:test';
import { render } from 'ink-testing-library';
import { Box, Text } from 'ink';
import {
  Chat,
  ChatEntryView,
  QueuedMessages,
  Transcript,
  User,
} from '@/cli/components/chat/index.tsx';
import { formatToolDetails } from '@/cli/components/chat/toolCall.tsx';
import Approval from '@/cli/components/approval/index.tsx';
import { sanitizeText } from '@/cli/sanitize.ts';
import { darkTheme } from '@/cli/theme/dark.ts';
import { ThemeProvider } from '@/cli/theme/index.ts';
import type { ChatEntry, ChatState } from '@/cli/state/chat.ts';

describe('Chat', () => {
  let rendered: ReturnType<typeof render> | null = null;

  afterEach(() => {
    rendered?.unmount();
    rendered = null;
  });

  test('renders transcript entries and streaming Markdown', async () => {
    const chat: ChatState = {
      completed: [
        {
          id: 'user',
          type: 'user',
          content: 'question',
          status: 'completed',
        },
        {
          id: 'assistant',
          type: 'assistant',
          content: 'answer',
          refusal: false,
        },
        {
          id: 'tool',
          type: 'tool',
          name: 'read_file',
          status: 'completed',
          view: {
            target: 'src/run/run.ts',
            args: [{ key: 'offset', value: '1' }],
            facts: ['lines 1-80 of 120'],
            bytes: 2_048,
            durationMs: 46,
          },
        },
      ],
      active: {
        id: 'active',
        runId: 1,
        turn: 2,
        text: 'streaming **text**',
        refusal: false,
      },
      activity: null,
    };
    rendered = render(
      <ThemeProvider>
        <Transcript items={chat.completed} />
        <Chat chat={chat} />
      </ThemeProvider>,
    );
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('✓ question');
    expect(frame).toContain('answer');
    expect(frame).toContain('read_file src/run/run.ts');
    expect(frame).not.toContain('✓ read_file');
    const tool = (rendered.lastFrame() ?? '')
      .split('\n')
      .find(line => line.includes('read_file src/run/run.ts'));
    expect(tool?.startsWith('  read_file')).toBe(true);
    expect(tool?.startsWith('   read_file')).toBe(false);
    expect(frame).toContain(
      'offset=1 · lines 1-80 of 120 · 2.0 KB · 46 ms',
    );
    expect(frame).toContain('streaming text▌');
    expect(frame).not.toContain('**');
  });

  test('renders edit diffs without replacement arguments', async () => {
    const item: ChatEntry = {
      id: 'edit',
      type: 'tool',
      name: 'edit_file',
      status: 'completed',
      view: {
        target: 'src/example.ts',
        args: [],
        facts: ['1 replacement', 'line 12', '+1 -1'],
        bytes: 42,
        durationMs: 8,
        diff: {
          lines: [
            { kind: 'removed', oldLine: 12, text: 'return before;' },
            { kind: 'added', newLine: 12, text: 'return after;' },
            { kind: 'context', oldLine: 13, newLine: 13, text: '}' },
          ],
          truncated: true,
        },
      },
    };
    rendered = render(
      <ThemeProvider>
        <Transcript items={[item]} />
      </ThemeProvider>,
    );
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('edit_file src/example.ts');
    expect(frame).toContain('1 replacement · line 12 · +1 -1 · 8 ms');
    expect(frame).toContain('12 - return before;');
    expect(frame).toContain('12 + return after;');
    expect(frame).toContain('13   }');
    expect(frame).toContain('... diff truncated');
    expect(frame).not.toContain('old_text=');
    expect(frame).not.toContain('42 B');
    const lines = frame.split('\n');
    const facts = lines.findIndex(line => line.includes('1 replacement'));
    const diff = lines.findIndex(line => line.includes('12 - return before;'));
    expect(diff - facts).toBe(2);
  });

  test('colors added and removed line counts', () => {
    const parts = formatToolDetails(
      ['1 replacement', 'line 12', '+2 -1'],
      darkTheme.colors,
    );

    expect(parts).toContainEqual({
      text: '+2',
      color: darkTheme.colors.role.path,
    });
    expect(parts).toContainEqual({
      text: '-1',
      color: darkTheme.colors.feedback.error,
    });
  });

  test('sanitizes terminal control characters in tool output', async () => {
    const item: ChatEntry = {
      id: 'unsafe-edit',
      type: 'tool',
      name: 'edit_file',
      status: 'completed',
      view: {
        target: 'src/\u001B[31mexample\u202E.ts',
        args: [],
        facts: ['1 replacement', 'line 1', '+1 -0'],
        bytes: 0,
        diff: {
          lines: [{
            kind: 'added',
            newLine: 1,
            text: 'safe\u001B]8;;https://example.test\u0007\ttext',
          }],
          truncated: false,
        },
      },
    };
    rendered = render(
      <ThemeProvider>
        <Transcript items={[item]} />
      </ThemeProvider>,
    );
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).not.toContain('\u001B');
    expect(frame).not.toContain('\u0007');
    expect(frame).toContain('safe');
    expect(frame).toContain('text');
    expect(sanitizeText('\t')).toBe('    ');
    expect(sanitizeText('a\u202Eb\u2066c\u2069d\u200Be'))
      .toBe('a\uFFFDb\uFFFDc\uFFFDd\uFFFDe');
  });

  test('renders every activity state', async () => {
    rendered = render(
      <ThemeProvider>
        <Chat
          chat={{
            completed: [],
            active: null,
            activity: {
              type: 'thinking',
              startedAt: performance.now() - 1_200,
            },
          }}
        />
        <Chat
          chat={{
            completed: [],
            active: null,
            activity: {
              type: 'compacting',
              startedAt: performance.now() - 1_200,
            },
          }}
        />
        <Chat
          chat={{
            completed: [],
            active: null,
            activity: {
              type: 'tool',
              name: 'read_file',
              callId: 'call-1',
              target: 'src/run/run.ts',
              args: [{ key: 'offset', value: '1' }],
              startedAt: performance.now() - 1_200,
            },
          }}
        />
        <Chat
          chat={{
            completed: [],
            active: null,
            activity: {
              type: 'tool',
              name: 'run_command',
              callId: 'call-2',
              target: 'git status',
              args: [],
              startedAt: performance.now() - 39_000,
              hideDuration: true,
            },
          }}
        />
      </ThemeProvider>,
    );
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('Thinking...');
    expect(frame).toContain('Compacting context...');
    expect(frame).toMatch(/Thinking\.\.\. \d+s/u);
    expect(frame).toMatch(/Compacting context\.\.\. \d+s/u);
    expect(frame).toContain('read_file src/run/run.ts');
    expect(frame).toContain('offset=1');
    expect(frame).toMatch(/\d+\.\ds/u);
    const thinking = (rendered.lastFrame() ?? '')
      .split('\n')
      .find(line => line.includes('Thinking...'));
    const compacting = (rendered.lastFrame() ?? '')
      .split('\n')
      .find(line => line.includes('Compacting context...'));
    expect(thinking?.startsWith('  Thinking...')).toBe(true);
    expect(thinking?.startsWith('   Thinking...')).toBe(false);
    expect(thinking?.startsWith('      Thinking...')).toBe(false);
    expect(compacting?.startsWith('  Compacting context...')).toBe(true);
    const command = (rendered.lastFrame() ?? '')
      .split('\n')
      .find(line => line.includes('run_command git status'));
    expect(command?.startsWith('  run_command git status')).toBe(true);
    expect(command).not.toMatch(/\d+\.\ds/u);
  });

  test('renders command execution duration without the approval total', async () => {
    const item: ChatEntry = {
      id: 'command',
      type: 'tool',
      name: 'run_command',
      status: 'completed',
      view: {
        target: 'git status',
        args: [],
        facts: ['exit 0', '1.2s'],
        bytes: 12,
        durationMs: 39_000,
        hideDuration: true,
      },
    };
    rendered = render(
      <ThemeProvider>
        <Transcript items={[item]} />
      </ThemeProvider>,
    );
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('run_command git status');
    expect(frame).toContain('exit 0');
    expect(frame).toContain('1.2s');
    expect(frame).not.toContain('39s');
  });

  test('freezes the running command duration when execution ends', async () => {
    rendered = render(
      <ThemeProvider>
        <Chat
          chat={{
            completed: [],
            active: null,
            activity: {
              type: 'tool',
              name: 'run_command',
              callId: 'command',
              target: 'npm test',
              args: [],
              startedAt: performance.now() - 39_000,
              durationMs: 38,
            },
          }}
        />
      </ThemeProvider>,
    );
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('run_command npm test');
    expect(frame).toContain('38 ms');
    expect(frame).not.toContain('39s');
  });

  test('naturally wraps long tool targets without truncation', async () => {
    const tail = 'TAIL_MARKER';
    const item: ChatEntry = {
      id: 'command',
      type: 'tool',
      name: 'run_command',
      status: 'completed',
      view: {
        target: `git add ${'x'.repeat(160)} ${tail}`,
        args: [],
        facts: ['exit 0'],
        bytes: 0,
        hideDuration: true,
      },
    };
    rendered = render(
      <ThemeProvider>
        <Transcript items={[item]} />
      </ThemeProvider>,
    );
    Object.defineProperty(rendered.stdout, 'columns', {
      configurable: true,
      value: 40,
    });
    rendered.stdout.emit('resize');
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('run_command git add');
    expect(frame).toContain(tail);
  });

  test('hides duplicate tool activity while approval is pending', async () => {
    rendered = render(
      <ThemeProvider>
        <Box flexDirection='column' rowGap={1}>
          <Chat
            chat={{
              completed: [],
              active: null,
              activity: {
                type: 'tool',
                name: 'run_command',
                callId: 'call-command',
                target: 'git status',
                args: [],
                startedAt: performance.now(),
                hideDuration: true,
              },
            }}
            hideActivity
          />
          <Approval
            request={{
              id: 1,
              title: 'Would you like to run this command?',
              detail: 'git status',
            }}
            cwd='/workspace'
            canApprove
          />
        </Box>
      </ThemeProvider>,
    );
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).not.toContain('run_command git status');
    expect(frame).toContain('Would you like to run this command?');
    expect(frame).toContain('git status · /workspace');
  });

  test('renders all user message statuses', async () => {
    const items: ChatEntry[] = [
      { id: 'queued', type: 'user', content: 'queued', status: 'queued' },
      { id: 'blocked', type: 'user', content: 'blocked', status: 'blocked' },
      { id: 'running', type: 'user', content: 'running', status: 'running' },
      {
        id: 'completed',
        type: 'user',
        content: 'completed',
        status: 'completed',
      },
      { id: 'failed', type: 'user', content: 'failed', status: 'failed' },
      { id: 'stopped', type: 'user', content: 'stopped', status: 'stopped' },
    ];
    rendered = render(
      <ThemeProvider>
        <Transcript items={items} />
      </ThemeProvider>,
    );
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('○ queued');
    expect(frame).toContain('! blocked');
    expect(frame).toContain('⠋ running');
    expect(frame).toContain('✓ completed');
    expect(frame).toContain('× failed');
    expect(frame).toContain('− stopped');
  });

  test('renders user messages independently', async () => {
    rendered = render(
      <ThemeProvider>
        <User content='independent message' status='running' />
      </ThemeProvider>,
    );
    await renderTicks();

    expect(rendered.lastFrame()).toContain('⠋ independent message');
  });

  test('uses internal padding without external user margins', async () => {
    rendered = render(
      <ThemeProvider>
        <User content='spaced message' status='completed' />
      </ThemeProvider>,
    );
    await renderTicks();

    const lines = (rendered.lastFrame() ?? '').split('\n');
    const messageLine = lines.findIndex(line => line.includes('✓ spaced message'));
    expect(messageLine).toBe(1);
  });

  test('uses one blank line between conversation blocks', async () => {
    const items: ChatEntry[] = [
      {
        id: 'assistant',
        type: 'assistant',
        content: '正文',
        refusal: false,
      },
      {
        id: 'tool-1',
        type: 'tool',
        name: 'run_command',
        status: 'completed',
        view: {
          target: 'git status',
          args: [],
          facts: ['exit 0'],
          bytes: 0,
          hideDuration: true,
        },
      },
      {
        id: 'tool-2',
        type: 'tool',
        name: 'read_file',
        status: 'completed',
        view: {
          target: 'src/index.ts',
          args: [],
          facts: [],
          bytes: 0,
          hideDuration: true,
        },
      },
      {
        id: 'assistant-2',
        type: 'assistant',
        content: '继续',
        refusal: false,
      },
    ];
    rendered = render(
      <ThemeProvider>
        <Transcript items={items} />
      </ThemeProvider>,
    );
    await renderTicks();

    expect(rendered.lastFrame()?.split('\n')).toEqual([
      '  正文',
      '',
      '  run_command git status',
      '  exit 0',
      '',
      '  read_file src/index.ts',
      '',
      '  继续',
    ]);
  });

  test('renders tool failures and notice levels', async () => {
    const items: ChatEntry[] = [
      {
        id: 'tool',
        type: 'tool',
        name: 'read_file',
        status: 'error',
        view: {
          target: 'missing.ts',
          args: [{ key: 'offset', value: '1' }],
          facts: [],
          bytes: 21,
          durationMs: 4,
          preview: 'cannot read the file',
        },
      },
      {
        id: 'notice',
        type: 'notice',
        level: 'info',
        message: 'context compacted',
      },
    ];
    rendered = render(
      <ThemeProvider>
        <Transcript items={items} />
      </ThemeProvider>,
    );
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('read_file missing.ts');
    expect(frame).not.toContain('× read_file');
    expect(frame).toContain('offset=1 · 21 B · 4 ms');
    expect(frame).toContain('cannot read the file');
    expect(frame.indexOf('cannot read the file')).toBeLessThan(
      frame.indexOf('offset=1'),
    );
    expect(frame).toContain('context compacted');
  });

  test('renders complete multiline tool errors', async () => {
    const error = [
      '\u001B[31mValidation failed:',
      ...Array.from({ length: 20 }, (_, index) => `detail-${index}`),
      'TAIL_MARKER',
    ].join('\n');
    rendered = render(
      <ThemeProvider>
        <ChatEntryView
          item={{
            id: 'tool',
            type: 'tool',
            name: 'read_file',
            status: 'error',
            view: {
              args: [],
              facts: [],
              bytes: Buffer.byteLength(error),
              preview: error,
            },
          }}
        />
      </ThemeProvider>,
    );
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).not.toContain('\u001B');
    expect(frame).toContain('TAIL_MARKER');
    expect(frame.split('\n').length).toBeGreaterThan(10);
  });

  test('renders notices without bottom spacing', async () => {
    rendered = render(
      <ThemeProvider>
        <Box flexDirection='column'>
          <ChatEntryView
            item={{
              id: 'error',
              type: 'notice',
              level: 'error',
              message: 'Model request failed',
            }}
          />
          <Text>next</Text>
        </Box>
      </ThemeProvider>,
    );
    await renderTicks();

    expect(rendered.lastFrame()).toBe('  Model request failed\nnext');
  });

  test('marks queued messages as blocked when admission is blocked', async () => {
    rendered = render(
      <ThemeProvider>
        <QueuedMessages
          messages={[
            { id: 1, content: 'first' },
            { id: 2, content: 'second' },
          ]}
          blocked
        />
      </ThemeProvider>,
    );
    await renderTicks();

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain('! first');
    expect(frame).toContain('! second');
  });
});

async function renderTicks(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0));
  await new Promise(resolve => setTimeout(resolve, 0));
}
