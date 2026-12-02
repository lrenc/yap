import { Writable } from 'node:stream';
import stringWidth from 'string-width';
import {
  type SelectionRange,
  contentBounds,
  isCellSelected,
  TextSelection,
} from './selection.ts';

const segmenter = new Intl.Segmenter(undefined, {
  granularity: 'grapheme',
});
const REPAINT_INTERVAL_MS = 16;

export class ScreenStream extends Writable {
  readonly isTTY: boolean;
  #output: NodeJS.WriteStream;
  #selection: TextSelection;
  #hasFrame = false;
  #lastText: string | undefined;
  #frameLines: readonly string[] = [];
  #cursorSuffix = '';
  #paintedRange: SelectionRange | undefined;
  #lastRepaint = 0;
  #repaintTimer: NodeJS.Timeout | undefined;
  #unsubscribe: () => void;
  #onResize = (): void => {
    this.emit('resize');
  };

  constructor(output: NodeJS.WriteStream, selection: TextSelection) {
    super();
    this.#output = output;
    this.#selection = selection;
    this.isTTY = output.isTTY;
    output.on('resize', this.#onResize);
    this.#unsubscribe = selection.onChange(() => {
      this.#requestRepaint();
    });
  }

  get columns(): number {
    return this.#output.columns;
  }

  get rows(): number {
    return this.#output.rows;
  }

  dispose(): void {
    this.#unsubscribe();
    if (this.#repaintTimer) {
      clearTimeout(this.#repaintTimer);
      this.#repaintTimer = undefined;
    }
    this.#output.off('resize', this.#onResize);
  }

  override _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    const input = chunk.toString();
    const frame = stripTerminalSequences(input);
    if (frame.length > 0) {
      this.#hasFrame = true;
      if (frame !== this.#lastText) {
        this.#lastText = frame;
        const parts = extractFrame(input);
        this.#frameLines = parts.lines;
        this.#cursorSuffix = parts.suffix;
        this.#selection.setFrame(frame.split('\n'));
      }
    } else {
      const cursor = extractCursorSuffix(input);
      if (cursor) {
        this.#cursorSuffix = cursor;
      }
    }
    const range = this.#selection.getRange();
    const output = range
      ? highlightSelection(input, range)
      : input;
    this.#output.write(output, error => {
      callback(error ?? null);
    });
    this.#paintedRange = range;
  }

  #requestRepaint(): void {
    const wait = Math.max(
      0,
      REPAINT_INTERVAL_MS - (performance.now() - this.#lastRepaint),
    );
    if (wait === 0) {
      this.#repaint();
      return;
    }
    if (this.#repaintTimer) {
      return;
    }
    this.#repaintTimer = setTimeout(() => {
      this.#repaintTimer = undefined;
      this.#repaint();
    }, wait);
    this.#repaintTimer.unref();
  }

  #repaint(): void {
    if (!this.#hasFrame) {
      return;
    }
    this.#lastRepaint = performance.now();
    const range = this.#selection.getRange();
    const rows = new Set<number>();
    for (const selected of [this.#paintedRange, range]) {
      if (!selected) {
        continue;
      }
      for (
        let row = selected.start.row;
        row <= selected.end.row;
        row += 1
      ) {
        rows.add(row);
      }
    }
    if (rows.size === 0) {
      return;
    }
    let frame = '\x1b[?2026h';
    for (const row of [...rows].sort((left, right) => left - right)) {
      const line = this.#frameLines[row] ?? '';
      const output = range
        ? highlightSelection(line, range, row)
        : line;
      frame += `\x1b[${row + 1};1H\x1b[2K${output}\x1b[0m`;
    }
    frame += `\x1b[${this.#frameLines.length};1H`;
    frame += `${this.#cursorSuffix}\x1b[?2026l`;
    this.#output.write(frame);
    this.#paintedRange = range;
  }
}

export function stripTerminalSequences(input: string): string {
  let output = '';
  for (const token of tokenize(input)) {
    if (token.type === 'text') {
      output += token.value;
    } else if (token.value === '\n') {
      output += '\n';
    }
  }
  return output;
}

export function highlightSelection(
  input: string,
  range: SelectionRange,
  rowOffset = 0,
): string {
  let output = '';
  let row = rowOffset;
  let col = 0;
  const bounds = stripTerminalSequences(input)
    .split('\n')
    .map(line => contentBounds(line));
  for (const token of tokenize(input)) {
    if (token.value === '\n') {
      output += '\n';
      row += 1;
      col = 0;
      continue;
    }
    if (token.type === 'control') {
      output += token.value;
      if (token.value === '\r') {
        col = 0;
      }
      continue;
    }
    for (const { segment } of segmenter.segment(token.value)) {
      const width = Math.max(1, stringWidth(segment));
      const limit = bounds[row - rowOffset];
      const withinText = limit
        ? col >= limit.start && col <= limit.end
        : false;
      if (
        withinText
        && isCellSelected(range, row, col, width)
      ) {
        output += `\x1b[7m${segment}\x1b[27m`;
      } else {
        output += segment;
      }
      col += width;
    }
  }
  return output;
}

type Token =
  | { type: 'text'; value: string; start: number; end: number }
  | { type: 'control'; value: string; start: number; end: number };

export function extractFrame(input: string): {
  lines: readonly string[];
  suffix: string;
} {
  const tokens = [...tokenize(input)];
  const first = tokens.find(token => (
    token.type === 'text' || token.value === '\n'
  ));
  if (!first) {
    return { lines: [], suffix: '' };
  }
  let start = first.start;
  let index = tokens.indexOf(first);
  while (index > 0) {
    const previous = tokens[index - 1];
    if (
      previous?.type !== 'control'
      || !/^\x1b\[[\d;:]*m$/u.test(previous.value)
    ) {
      break;
    }
    start = previous.start;
    index -= 1;
  }
  const last = tokens.findLast(token => (
    token.type === 'text' && token.value.trim() !== ''
  ));
  const end = last?.end ?? input.length;
  return {
    lines: input.slice(start, end).split('\n'),
    suffix: input.slice(end),
  };
}

export function extractCursorSuffix(input: string): string | undefined {
  const sequences = input.replace(/\x1b\[\?2026[hl]/gu, '');
  const hide = sequences.lastIndexOf('\x1b[?25l');
  if (hide >= 0) {
    return sequences.slice(hide);
  }
  if (sequences.includes('\x1b[?25h')) {
    return sequences;
  }
  return undefined;
}

function* tokenize(input: string): Generator<Token> {
  let index = 0;
  while (index < input.length) {
    const char = input[index];
    if (char === '\x1b') {
      const end = findEscapeEnd(input, index);
      yield {
        type: 'control',
        value: input.slice(index, end),
        start: index,
        end,
      };
      index = end;
      continue;
    }
    if (char === '\n' || char === '\r') {
      yield {
        type: 'control',
        value: char,
        start: index,
        end: index + 1,
      };
      index += 1;
      continue;
    }
    if (char !== undefined && char < ' ' && char !== '\t') {
      yield {
        type: 'control',
        value: char,
        start: index,
        end: index + 1,
      };
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < input.length) {
      const next = input[end];
      if (
        next === '\x1b'
        || next === '\n'
        || next === '\r'
        || (next !== undefined && next < ' ' && next !== '\t')
      ) {
        break;
      }
      end += 1;
    }
    yield {
      type: 'text',
      value: input.slice(index, end),
      start: index,
      end,
    };
    index = end;
  }
}

function findEscapeEnd(input: string, start: number): number {
  const kind = input[start + 1];
  if (kind === '[') {
    let index = start + 2;
    while (index < input.length) {
      const code = input.charCodeAt(index);
      if (code >= 0x40 && code <= 0x7e) {
        return index + 1;
      }
      index += 1;
    }
    return input.length;
  }
  if (kind === ']') {
    return findStringTerminator(input, start + 2);
  }
  if (
    kind === 'P'
    || kind === 'X'
    || kind === '^'
    || kind === '_'
  ) {
    return findStringTerminator(input, start + 2);
  }
  return Math.min(input.length, start + 2);
}

function findStringTerminator(input: string, start: number): number {
  let index = start;
  while (index < input.length) {
    if (input[index] === '\x07') {
      return index + 1;
    }
    if (
      input[index] === '\x1b'
      && input[index + 1] === '\\'
    ) {
      return index + 2;
    }
    index += 1;
  }
  return input.length;
}
