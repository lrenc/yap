import { describe, expect, test } from 'bun:test';
import {
  buildEditDiff,
  MAX_DIFF_LINE_CHARS,
} from '@/tools/internal/diff.ts';

describe('buildEditDiff', () => {
  test('shows changed lines with shared context and line numbers', () => {
    const content = 'one\ntwo\nthree\nfour';
    const oldText = 'two\nthree';
    const newText = 'TWO\nthree';

    expect(buildEditDiff({
      content,
      matches: [content.indexOf(oldText)],
      oldText,
      newText,
    })).toEqual({
      lines: [
        {
          kind: 'removed',
          oldLine: 2,
          text: 'two',
        },
        {
          kind: 'added',
          newLine: 2,
          text: 'TWO',
        },
        {
          kind: 'context',
          oldLine: 3,
          newLine: 3,
          text: 'three',
        },
      ],
      truncated: false,
      addedLines: 1,
      removedLines: 1,
    });
  });

  test('shows inserted lines after shared content', () => {
    const content = 'one\ntwo\nthree';
    const oldText = 'two\n';
    const newText = 'two\ninserted';

    expect(buildEditDiff({
      content,
      matches: [content.indexOf(oldText)],
      oldText,
      newText,
    }).lines).toEqual([
      {
        kind: 'context',
        oldLine: 2,
        newLine: 2,
        text: 'two',
      },
      {
        kind: 'added',
        newLine: 3,
        text: 'inserted',
      },
    ]);
    expect(buildEditDiff({
      content,
      matches: [content.indexOf(oldText)],
      oldText,
      newText,
    })).toMatchObject({
      addedLines: 1,
      removedLines: 0,
    });
  });

  test('shows a final newline change', () => {
    const content = 'two\n';
    const oldText = 'two\n';
    const newText = 'two';

    expect(buildEditDiff({
      content,
      matches: [0],
      oldText,
      newText,
    })).toMatchObject({
      addedLines: 1,
      removedLines: 1,
      lines: [
        {
          kind: 'removed',
          oldLine: 1,
          text: 'two',
        },
        {
          kind: 'added',
          newLine: 1,
          text: 'two',
        },
      ],
    });
  });

  test('counts separated changes within one block', () => {
    const content = 'a\nb\nc\nd';
    const oldText = 'a\nb\nc\nd';
    const newText = 'a\nB\nc\nD';

    const diff = buildEditDiff({
      content,
      matches: [0],
      oldText,
      newText,
    });

    expect(diff.addedLines).toBe(2);
    expect(diff.removedLines).toBe(2);
    expect(diff.lines).toEqual([
      {
        kind: 'context',
        oldLine: 1,
        newLine: 1,
        text: 'a',
      },
      {
        kind: 'removed',
        oldLine: 2,
        text: 'b',
      },
      {
        kind: 'added',
        newLine: 2,
        text: 'B',
      },
      {
        kind: 'context',
        oldLine: 3,
        newLine: 3,
        text: 'c',
      },
      {
        kind: 'removed',
        oldLine: 4,
        text: 'd',
      },
      {
        kind: 'added',
        newLine: 4,
        text: 'D',
      },
    ]);
  });

  test('truncates large diffs', () => {
    const content = 'target';
    const diff = buildEditDiff({
      content,
      matches: [0],
      oldText: 'target',
      newText: Array.from(
        { length: 20 },
        (_, index) => `line ${index + 1}`,
      ).join('\n'),
    });

    expect(diff.lines).toHaveLength(12);
    expect(diff.truncated).toBe(true);
    expect(diff.addedLines).toBe(20);
    expect(diff.removedLines).toBe(1);
  });

  test('truncates long diff lines and marks the diff', () => {
    const long = '界'.repeat(MAX_DIFF_LINE_CHARS * 10);
    const diff = buildEditDiff({
      content: 'target',
      matches: [0],
      oldText: 'target',
      newText: long,
    });
    const added = diff.lines.find(line => line.kind === 'added');

    expect(added?.text).toHaveLength(MAX_DIFF_LINE_CHARS);
    expect(added?.text).toEndWith('...');
    expect(diff.truncated).toBe(true);
  });

  test('omits counts when the diff exceeds the edit limit', () => {
    const oldText = Array.from(
      { length: 2_100 },
      (_, index) => `old ${index}`,
    ).join('\n');
    const newText = Array.from(
      { length: 2_100 },
      (_, index) => `new ${index}`,
    ).join('\n');

    const diff = buildEditDiff({
      content: oldText,
      matches: [0],
      oldText,
      newText,
    });

    expect(diff.addedLines).toBeUndefined();
    expect(diff.removedLines).toBeUndefined();
  });
});
