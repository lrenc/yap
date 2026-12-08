import { describe, expect, test } from 'bun:test';
import type { MouseEvent } from '@/terminal/mouse.ts';
import { TextSelection } from '@/terminal/selection.ts';

describe('TextSelection', () => {
  test('copies a selection across visible lines', () => {
    const selection = new TextSelection();
    selection.setFrame([
      'alpha beta',
      'second line',
      'third',
    ]);
    const copied: string[] = [];
    selection.onCopy(text => copied.push(text));

    selection.handleMouse(mouse('press', 0, 0));
    selection.handleMouse(mouse('drag', 5, 0));
    selection.handleMouse(mouse('drag', 5, 1));
    selection.handleMouse(mouse('release', 5, 1));

    expect(copied).toEqual(['alpha beta\nsecond']);
    expect(selection.getText()).toBe('alpha beta\nsecond');
  });

  test('normalizes selections dragged upward', () => {
    const selection = new TextSelection();
    selection.setFrame(['alpha beta', 'second line']);
    selection.handleMouse(mouse('press', 5, 1));
    selection.handleMouse(mouse('drag', 2, 0));
    selection.handleMouse(mouse('release', 2, 0));

    expect(selection.getText()).toBe('pha beta\nsecond');
  });

  test('does not copy a click without dragging', () => {
    const selection = new TextSelection();
    selection.setFrame(['alpha']);
    const copied: string[] = [];
    selection.onCopy(text => copied.push(text));
    selection.handleMouse(mouse('press', 0, 0));
    selection.handleMouse(mouse('release', 0, 0));

    expect(copied).toEqual([]);
    expect(selection.hasSelection()).toBe(false);
  });

  test('handles wide characters by terminal cell width', () => {
    const selection = new TextSelection();
    selection.setFrame(['你好abc']);
    selection.handleMouse(mouse('press', 0, 0));
    selection.handleMouse(mouse('drag', 3, 0));
    selection.handleMouse(mouse('release', 3, 0));

    expect(selection.getText()).toBe('你好');
  });

  test('clears a stale selection when the wheel scrolls', () => {
    const selection = new TextSelection();
    selection.setFrame(['alpha']);
    selection.handleMouse(mouse('press', 0, 0));
    selection.handleMouse(mouse('drag', 2, 0));

    selection.handleMouse({
      type: 'wheel',
      button: 'none',
      x: 0,
      y: 0,
    });

    expect(selection.hasSelection()).toBe(false);
  });

  test('does not select blocked rows such as the input box', () => {
    const selection = new TextSelection();
    selection.setFrame(['content', 'placeholder', 'footer']);
    selection.setBlockedRows([{ start: 1, end: 2 }]);
    const copied: string[] = [];
    selection.onCopy(text => copied.push(text));
    selection.handleMouse(mouse('press', 0, 1));
    selection.handleMouse(mouse('drag', 4, 1));
    selection.handleMouse(mouse('release', 4, 1));

    expect(selection.hasSelection()).toBe(false);
    expect(copied).toEqual([]);
  });

  test('clamps a drag that crosses a blocked row', () => {
    const selection = new TextSelection();
    selection.setFrame(['content', 'placeholder', 'footer']);
    selection.setBlockedRows([{ start: 1, end: 2 }]);
    selection.handleMouse(mouse('press', 0, 0));
    selection.handleMouse(mouse('drag', 20, 2));

    expect(selection.getText()).toBe('content');
    expect(selection.getRange()).toEqual({
      start: { row: 0, col: 0 },
      end: { row: 0, col: 20 },
    });
  });

  test('copies the active selection on demand', () => {
    const selection = new TextSelection();
    selection.setFrame(['alpha']);
    const copied: string[] = [];
    selection.onCopy(text => copied.push(text));
    selection.handleMouse(mouse('press', 0, 0));
    selection.handleMouse(mouse('drag', 2, 0));

    expect(selection.copyActive()).toBe(true);
    expect(copied).toEqual(['alp']);
  });

  test('preserves indentation but excludes trailing whitespace', () => {
    const selection = new TextSelection();
    selection.setFrame([
      '  alpha beta   ',
      ' second  ',
    ]);
    selection.handleMouse(mouse('press', 0, 0));
    selection.handleMouse(mouse('drag', 20, 1));

    expect(selection.getText()).toBe('  alpha beta\n second');
  });

  test('can replace a frame and clear its stale selection', () => {
    const selection = new TextSelection();
    selection.setFrame(['alpha']);
    selection.handleMouse(mouse('press', 0, 0));
    selection.handleMouse(mouse('drag', 2, 0));

    selection.setFrame(['notice', 'alpha'], true);

    expect(selection.hasSelection()).toBe(false);
  });
});

function mouse(
  type: MouseEvent['type'],
  x: number,
  y: number,
): MouseEvent {
  return {
    type,
    button: 'left',
    x,
    y,
  };
}
