import { diffLines as computeLineChanges } from 'diff';
import type {
  ToolDiff,
  ToolDiffLine,
} from '@/tools/types.ts';

const MAX_DIFF_LINES = 12;
const MAX_EDIT_LENGTH = 2_000;
const DIFF_TIMEOUT_MS = 100;
export const MAX_DIFF_LINE_CHARS = 500;

export interface EditDiff extends ToolDiff {
  addedLines?: number;
  removedLines?: number;
}

interface LineEdit {
  kind: ToolDiffLine['kind'];
  oldIndex?: number;
  newIndex?: number;
  text: string;
}

export function buildEditDiff({
  content,
  matches,
  oldText,
  newText,
}: {
  content: string;
  matches: readonly number[];
  oldText: string;
  newText: string;
}): EditDiff {
  const changes = computeLineChanges(oldText, newText, {
    maxEditLength: MAX_EDIT_LENGTH,
    timeout: DIFF_TIMEOUT_MS,
  });
  const ordered = orderChanges(changes === undefined
    ? fallbackChanges(oldText, newText)
    : changesToEdits(changes));
  const visible = trimContext(ordered);
  const addedLines = changes === undefined
    ? undefined
    : ordered.filter(line => line.kind === 'added').length * matches.length;
  const removedLines = changes === undefined
    ? undefined
    : ordered.filter(line => line.kind === 'removed').length * matches.length;
  const lines: ToolDiffLine[] = [];
  let truncated = false;
  let lineDelta = 0;

  const push = (line: ToolDiffLine): boolean => {
    if (lines.length >= MAX_DIFF_LINES) {
      truncated = true;
      return false;
    }
    const display = limitDiffLine(line.text);
    if (display.truncated) {
      truncated = true;
    }
    lines.push({
      ...line,
      text: display.text,
    });
    return true;
  };

  for (const match of matches) {
    const oldStart = lineNumberAt(content, match);
    const newStart = oldStart + lineDelta;

    for (const edit of visible) {
      if (!push({
        kind: edit.kind,
        ...(edit.oldIndex === undefined
          ? {}
          : { oldLine: oldStart + edit.oldIndex }),
        ...(edit.newIndex === undefined
          ? {}
          : { newLine: newStart + edit.newIndex }),
        text: edit.text,
      })) {
        break;
      }
    }
    if (truncated) {
      break;
    }
    lineDelta += lineBreakCount(newText) - lineBreakCount(oldText);
  }

  return {
    lines,
    truncated,
    ...(addedLines === undefined ? {} : { addedLines }),
    ...(removedLines === undefined ? {} : { removedLines }),
  };
}

function changesToEdits(
  changes: readonly {
    value: string;
    added?: boolean;
    removed?: boolean;
  }[],
): LineEdit[] {
  const edits: LineEdit[] = [];
  let oldIndex = 0;
  let newIndex = 0;
  for (const change of changes) {
    for (const line of splitLines(change.value)) {
      const text = stripLineEnding(line);
      if (change.added) {
        edits.push({ kind: 'added', newIndex, text });
        newIndex += 1;
      } else if (change.removed) {
        edits.push({ kind: 'removed', oldIndex, text });
        oldIndex += 1;
      } else {
        edits.push({
          kind: 'context',
          oldIndex,
          newIndex,
          text,
        });
        oldIndex += 1;
        newIndex += 1;
      }
    }
  }
  return edits;
}

function fallbackChanges(oldText: string, newText: string): LineEdit[] {
  return [
    ...splitLines(oldText).map((line, oldIndex): LineEdit => ({
      kind: 'removed',
      oldIndex,
      text: stripLineEnding(line),
    })),
    ...splitLines(newText).map((line, newIndex): LineEdit => ({
      kind: 'added',
      newIndex,
      text: stripLineEnding(line),
    })),
  ];
}

function orderChanges(edits: readonly LineEdit[]): LineEdit[] {
  const ordered: LineEdit[] = [];
  let index = 0;
  while (index < edits.length) {
    const edit = edits[index];
    if (!edit) {
      break;
    }
    if (edit.kind === 'context') {
      ordered.push(edit);
      index += 1;
      continue;
    }
    const changes: LineEdit[] = [];
    while (index < edits.length && edits[index]?.kind !== 'context') {
      const change = edits[index];
      if (change) {
        changes.push(change);
      }
      index += 1;
    }
    ordered.push(
      ...changes.filter(change => change.kind === 'removed'),
      ...changes.filter(change => change.kind === 'added'),
    );
  }
  return ordered;
}

function trimContext(edits: readonly LineEdit[]): LineEdit[] {
  return edits.filter((edit, index) => (
    edit.kind !== 'context'
    || edits[index - 1]?.kind !== 'context'
    || edits[index + 1]?.kind !== 'context'
  ));
}

export function lineBreakCount(text: string): number {
  return [...text.matchAll(/\r\n|\r|\n/g)].length;
}

export function lineNumberAt(text: string, index: number): number {
  return lineBreakCount(text.slice(0, index)) + 1;
}

export function limitDiffLine(text: string): {
  text: string;
  truncated: boolean;
} {
  if (text.length <= MAX_DIFF_LINE_CHARS) {
    return { text, truncated: false };
  }
  const marker = '...';
  let end = MAX_DIFF_LINE_CHARS - marker.length;
  const final = text.charCodeAt(end - 1);
  if (final >= 0xd800 && final <= 0xdbff) {
    end -= 1;
  }
  return {
    text: `${text.slice(0, end)}${marker}`,
    truncated: true,
  };
}

function splitLines(text: string): string[] {
  return text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/gu) ?? [];
}

function stripLineEnding(line: string): string {
  return line.replace(/(?:\r\n|\r|\n)$/u, '');
}
