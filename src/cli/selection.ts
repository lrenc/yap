import stringWidth from 'string-width';
import type { MouseEvent } from './input/mouse.ts';

export interface SelectionPoint {
  row: number;
  col: number;
}

export interface SelectionRange {
  start: SelectionPoint;
  end: SelectionPoint;
}

export interface BlockedRows {
  start: number;
  end: number;
}

const segmenter = new Intl.Segmenter(undefined, {
  granularity: 'grapheme',
});

export class TextSelection {
  #lines: readonly string[] = [];
  #blockedRows: readonly BlockedRows[] = [];
  #anchor: SelectionPoint | undefined;
  #focus: SelectionPoint | undefined;
  #region: BlockedRows | undefined;
  #pressed = false;
  #dragged = false;
  #changeListeners = new Set<() => void>();
  #copyListeners = new Set<(text: string) => void>();

  setFrame(lines: readonly string[]): void {
    this.#lines = [...lines];
  }

  setBlockedRows(rows: readonly BlockedRows[]): void {
    const next = rows
      .map(row => ({ start: row.start, end: row.end }))
      .sort((left, right) => left.start - right.start);
    const same = next.length === this.#blockedRows.length
      && next.every((row, index) => (
        row.start === this.#blockedRows[index]?.start
        && row.end === this.#blockedRows[index]?.end
      ));
    if (same) {
      return;
    }
    this.#blockedRows = next;
    if (this.#rangeOverlapsBlocked()) {
      this.clear();
    }
  }

  handleMouse(event: MouseEvent): void {
    if (event.type === 'wheel') {
      this.clear();
      return;
    }
    const releaseWithoutButton =
      event.type === 'release' && event.button === 'none';
    if (event.button !== 'left' && !releaseWithoutButton) {
      return;
    }
    let point = { row: event.y, col: event.x };
    if (event.type === 'press') {
      const region = this.#getRegion(point.row);
      if (!region) {
        this.clear();
        return;
      }
      const changed = this.hasSelection();
      this.#pressed = true;
      this.#dragged = false;
      this.#region = region;
      this.#anchor = point;
      this.#focus = point;
      if (changed) {
        this.#changed();
      }
      return;
    }
    if (!this.#pressed || !this.#anchor) {
      return;
    }
    if (this.#region) {
      point = {
        ...point,
        row: Math.max(
          this.#region.start,
          Math.min(this.#region.end, point.row),
        ),
      };
    } else if (!this.#getRegion(point.row)) {
      return;
    }
    if (event.type === 'drag') {
      if (!samePoint(this.#anchor, point)) {
        this.#dragged = true;
      }
      if (
        this.#dragged
        && (!this.#focus || !samePoint(this.#focus, point))
      ) {
        this.#focus = point;
        this.#changed();
      }
      return;
    }
    this.#pressed = false;
    if (this.#dragged) {
      this.#focus = point;
      this.#changed();
      const text = this.getText();
      if (text) {
        this.#emitCopy(text);
      } else {
        this.clear();
      }
      return;
    }
    this.clear();
  }

  getRange(): SelectionRange | undefined {
    if (!this.#dragged || !this.#anchor || !this.#focus) {
      return undefined;
    }
    if (comparePoints(this.#anchor, this.#focus) <= 0) {
      return { start: this.#anchor, end: this.#focus };
    }
    return { start: this.#focus, end: this.#anchor };
  }

  hasSelection(): boolean {
    return this.getRange() !== undefined;
  }

  copyActive(): boolean {
    const text = this.getText();
    if (!text) {
      return false;
    }
    this.#emitCopy(text);
    return true;
  }

  getText(): string | undefined {
    const range = this.getRange();
    if (!range) {
      return undefined;
    }
    const lines: string[] = [];
    for (let row = range.start.row; row <= range.end.row; row += 1) {
      const line = this.#lines[row] ?? '';
      const bounds = contentBounds(line);
      if (!bounds) {
        lines.push('');
        continue;
      }
      const start = row === range.start.row ? range.start.col : 0;
      let endCol = Number.MAX_SAFE_INTEGER;
      if (row === range.end.row) {
        endCol = range.end.col;
      }
      const end = Math.min(bounds.end, endCol);
      if (start > end) {
        lines.push('');
        continue;
      }
      lines.push(sliceByCells(line, start, end).trimEnd());
    }
    const text = lines.join('\n').replace(/^\n+|\n+$/gu, '');
    return text.length > 0 ? text : undefined;
  }

  clear(): void {
    const changed = this.#anchor !== undefined || this.#dragged;
    this.#pressed = false;
    this.#dragged = false;
    this.#anchor = undefined;
    this.#focus = undefined;
    this.#region = undefined;
    if (changed) {
      this.#changed();
    }
  }

  onChange(listener: () => void): () => void {
    this.#changeListeners.add(listener);
    return () => {
      this.#changeListeners.delete(listener);
    };
  }

  onCopy(listener: (text: string) => void): () => void {
    this.#copyListeners.add(listener);
    return () => {
      this.#copyListeners.delete(listener);
    };
  }

  #changed(): void {
    for (const listener of this.#changeListeners) {
      listener();
    }
  }

  #emitCopy(text: string): void {
    for (const listener of this.#copyListeners) {
      listener(text);
    }
  }

  #getRegion(row: number): BlockedRows | undefined {
    let start = 0;
    for (const blocked of this.#blockedRows) {
      if (row >= blocked.start && row < blocked.end) {
        return undefined;
      }
      if (row < blocked.start) {
        return { start, end: blocked.start - 1 };
      }
      start = blocked.end;
    }
    return { start, end: Number.MAX_SAFE_INTEGER };
  }

  #rangeOverlapsBlocked(): boolean {
    const range = this.getRange();
    if (!range) {
      return false;
    }
    return this.#blockedRows.some(blocked => (
      range.start.row < blocked.end
      && range.end.row >= blocked.start
    ));
  }
}

export function contentBounds(line: string): {
  start: number;
  end: number;
} | undefined {
  let col = 0;
  let start: number | undefined;
  let end: number | undefined;
  for (const { segment } of segmenter.segment(line)) {
    const next = col + Math.max(1, stringWidth(segment));
    if (/\S/u.test(segment)) {
      start ??= col;
      end = next - 1;
    }
    col = next;
  }
  if (start === undefined || end === undefined) {
    return undefined;
  }
  return { start, end };
}

export function isCellSelected(
  range: SelectionRange,
  row: number,
  col: number,
  width: number,
): boolean {
  if (row < range.start.row || row > range.end.row) {
    return false;
  }
  if (
    row === range.start.row
    && col + Math.max(1, width) - 1 < range.start.col
  ) {
    return false;
  }
  if (row === range.end.row && col > range.end.col) {
    return false;
  }
  return true;
}

function sliceByCells(line: string, start: number, end: number): string {
  let col = 0;
  let text = '';
  for (const { segment } of segmenter.segment(line)) {
    const width = stringWidth(segment);
    const next = col + Math.max(1, width);
    if (next > start && col <= end) {
      text += segment;
    }
    col = next;
    if (col > end) {
      break;
    }
  }
  return text;
}

function comparePoints(left: SelectionPoint, right: SelectionPoint): number {
  if (left.row !== right.row) {
    return left.row - right.row;
  }
  return left.col - right.col;
}

function samePoint(left: SelectionPoint, right: SelectionPoint): boolean {
  return left.row === right.row && left.col === right.col;
}
