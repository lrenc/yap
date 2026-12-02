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
import type { ChatEntry, ChatState } from '@/cli/state/chat.ts';
import { ThemeProvider } from '@/cli/theme/index.ts';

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

  test('adds top spacing to user messages', async () => {
    rendered = render(
      <ThemeProvider>
        <User content='spaced message' status='completed' />
      </ThemeProvider>,
    );
    await renderTicks();

    const lines = (rendered.lastFrame() ?? '').split('\n');
    const messageLine = lines.findIndex(line => line.includes('✓ spaced message'));
    expect(messageLine).toBe(2);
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
      'Validation failed:',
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
