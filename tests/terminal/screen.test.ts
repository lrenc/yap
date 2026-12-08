import { describe, expect, test } from 'bun:test';
import { PassThrough } from 'node:stream';
import {
  highlightSelection,
  ScreenStream,
  stripTerminalSequences,
} from '@/terminal/screen.ts';
import { TextSelection } from '@/terminal/selection.ts';

describe('terminal screen capture', () => {
  test('strips control sequences while preserving visible text', () => {
    const input = [
      '\x1b[?25l',
      '\x1b[31mhello\x1b[0m\n',
      '\x1b]8;;https://example.com\x07link\x1b]8;;\x07',
    ].join('');

    expect(stripTerminalSequences(input)).toBe(
      'hello\nlink',
    );
  });

  test('highlights only selected cells', () => {
    const input = '\x1b[31mabc\x1b[0m\ndef';
    const output = highlightSelection(input, {
      start: { row: 0, col: 1 },
      end: { row: 1, col: 0 },
    });

    expect(output).toContain('\x1b[7mb\x1b[27m');
    expect(output).toContain('\x1b[7mc\x1b[27m');
    expect(output).toContain('\x1b[7md\x1b[27m');
    expect(output).not.toContain('\x1b[7ma\x1b[27m');
  });

  test('tracks rows after leading and intermediate newlines', () => {
    const input = '\n YAP v0\nnext';
    const output = highlightSelection(input, {
      start: { row: 1, col: 1 },
      end: { row: 1, col: 3 },
    });

    expect(output).toContain('\x1b[7mY\x1b[27m');
    expect(output).toContain('\x1b[7mA\x1b[27m');
    expect(output).not.toContain('\x1b[7mn\x1b[27m');
  });

  test('does not highlight trailing blank cells', () => {
    const input = 'a b   \n x ';
    const output = highlightSelection(input, {
      start: { row: 0, col: 0 },
      end: { row: 1, col: 20 },
    });
    const highlightedSpaces =
      output.match(/\x1b\[7m \x1b\[27m/gu) ?? [];

    expect(highlightedSpaces).toHaveLength(1);
    expect(output).toContain('\x1b[7mx\x1b[27m');
  });

  test('captures a frame for selection and forwards its highlight', async () => {
    const output = createOutput();
    const selection = new TextSelection();
    const screen = new ScreenStream(output, selection);
    const chunks: string[] = [];
    output.on('data', chunk => chunks.push(String(chunk)));
    const frame = '\x1b[?25labc\ndef';

    await write(screen, frame);
    selection.handleMouse({
      type: 'press',
      button: 'left',
      x: 1,
      y: 0,
    });
    selection.handleMouse({
      type: 'drag',
      button: 'left',
      x: 2,
      y: 0,
    });

    expect(selection.getText()).toBe('bc');
    const repaint = chunks.at(-1) ?? '';
    expect(repaint).toContain('\x1b[1;1H');
    expect(repaint).toContain('\x1b[7mb\x1b[27m');
    expect(repaint).not.toContain('def');
    screen.dispose();
  });

  test('saves and restores the cursor without replaying the frame suffix', async () => {
    const output = createOutput();
    const selection = new TextSelection();
    const screen = new ScreenStream(output, selection);
    const chunks: string[] = [];
    output.on('data', chunk => chunks.push(String(chunk)));
    const frame = '\x1b[?25labc\ndef\x1b[1A\x1b[2G\x1b[?25h';

    await write(screen, frame);
    selection.handleMouse({
      type: 'press',
      button: 'left',
      x: 0,
      y: 0,
    });
    selection.handleMouse({
      type: 'drag',
      button: 'left',
      x: 1,
      y: 0,
    });

    const repaint = chunks.at(-1) ?? '';
    expect(repaint).toStartWith('\x1b7\x1b[?25l');
    expect(repaint).toContain('\x1b8\x1b[?25h');
    expect(repaint).not.toContain('\x1b[1A');
    expect(repaint).not.toContain('\x1b[2G');
    screen.dispose();
  });

  test('keeps the cursor hidden when the latest update hid it', async () => {
    const output = createOutput();
    const selection = new TextSelection();
    const screen = new ScreenStream(output, selection);
    const chunks: string[] = [];
    output.on('data', chunk => chunks.push(String(chunk)));
    await write(
      screen,
      '\x1b[?25labc\ndef\x1b[1A\x1b[2G\x1b[?25h',
    );
    await write(
      screen,
      '\x1b[?2026h\x1b[?25l\x1b[1G\x1b[1A\x1b[6G\x1b[?2026l',
    );
    selection.handleMouse({
      type: 'press',
      button: 'left',
      x: 0,
      y: 0,
    });
    selection.handleMouse({
      type: 'drag',
      button: 'left',
      x: 1,
      y: 0,
    });

    const repaint = chunks.at(-1) ?? '';
    expect(repaint).toContain('\x1b8\x1b[?25l');
    expect(repaint).not.toContain('\x1b[?25h');
    screen.dispose();
  });

  test('clears a selection when the frame changes', async () => {
    const output = createOutput();
    const selection = new TextSelection();
    const screen = new ScreenStream(output, selection);
    const chunks: string[] = [];
    output.on('data', chunk => chunks.push(String(chunk)));

    await write(screen, '\x1b[?25halpha\nbeta');
    selection.handleMouse({
      type: 'press',
      button: 'left',
      x: 0,
      y: 0,
    });
    selection.handleMouse({
      type: 'drag',
      button: 'left',
      x: 4,
      y: 0,
    });
    expect(selection.hasSelection()).toBe(true);

    await write(screen, '\x1b[?25hnotice\nalpha\nbeta');

    expect(selection.hasSelection()).toBe(false);
    expect(chunks.at(-1)).not.toContain('\x1b[7m');
    screen.dispose();
  });
});

function createOutput(): NodeJS.WriteStream {
  const output = new PassThrough();
  Object.assign(output, {
    isTTY: true,
    columns: 80,
    rows: 24,
  });
  return output as unknown as NodeJS.WriteStream;
}

function write(stream: ScreenStream, text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.write(text, error => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}
