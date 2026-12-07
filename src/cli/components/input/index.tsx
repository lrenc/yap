import stringWidth from 'string-width';
import { useTheme } from '@/cli/theme/index.ts';
import { useState, useRef, useMemo, useLayoutEffect } from 'react';
import {
  Box,
  Text,
  measureElement,
  useBoxMetrics,
  useCursor,
  useInput as useInkInput,
  usePaste,
} from 'ink';
import { createDraft, layoutInput, editInput, moveVerticalCursor } from '@/cli/state/input.ts';
import type { ReactNode } from 'react';
import type { DOMElement } from 'ink';
import type { InputLayout } from '@/cli/state/input.ts';
import type { Draft, DraftChangeReason } from '@/cli/types.ts';

const DEFAULT_MAX_ROWS = 8;
const EMPTY_LAYOUT: InputLayout = {
  rows: [],
  activeRow: 0,
  activeColumn: 0,
};

export interface InputProps {
  value: string;
  prefix?: ReactNode;
  prefixWidth?: number;
  prefixColor?: string;
  placeholder?: string;
  disabled?: boolean;
  multiline?: boolean;
  maxRows?: number;
  clearOnSubmit?: boolean;
  paddingX?: number;
  paddingY?: number;
  marginTop?: number;
  marginBottom?: number;
  onChange?: (value: string, reason: DraftChangeReason) => void;
  onCopy?: () => void;
  onSubmit?: (value: string) => void;
  onEscape?: () => void;
  onNavigate?: (direction: 'up' | 'down') => boolean;
}

export default function Input({
  value,
  prefix,
  prefixWidth = 2,
  prefixColor,
  placeholder = '',
  disabled = false,
  multiline = true,
  maxRows = DEFAULT_MAX_ROWS,
  clearOnSubmit = true,
  paddingX = 0,
  paddingY = 0,
  marginTop,
  marginBottom,
  onChange,
  onCopy,
  onSubmit,
  onEscape,
  onNavigate,
}: InputProps) {
  const theme = useTheme();
  const [draft, setDraft] = useState<Draft>(() => createDraft(value));
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  const ref = useRef<DOMElement>(null);
  const draftRef = useRef(draft);
  const preferredColumn = useRef<number | undefined>(undefined);
  const { width: measuredWidth, hasMeasured } = useBoxMetrics(ref);
  const { setCursorPosition } = useCursor();
  const active = !disabled;
  const rowLimit = Math.max(1, Math.floor(maxRows));

  useLayoutEffect(() => {
    if (draftRef.current.value === value) {
      return;
    }
    const next = createDraft(value);
    draftRef.current = next;
    setDraft(next);
  }, [value]);

  useLayoutEffect(() => {
    if (!active || !ref.current) {
      return;
    }
    const { x, y } = measureElement(ref.current);
    setOrigin(previous => (
      previous.x === x && previous.y === y ? previous : { x, y }
    ));
  });

  const displayValue = draft.value || placeholder;
  const displayCursor = draft.value ? draft.cursor : 0;
  const canLayout = hasMeasured && measuredWidth > 0;
  const layout = useMemo(() => (canLayout
    ? layoutInput(displayValue, displayCursor, measuredWidth)
    : EMPTY_LAYOUT
  ), [
    canLayout,
    displayValue,
    displayCursor,
    measuredWidth,
  ]);
  const { rows, activeRow } = layout;
  const start = Math.min(
    Math.max(0, activeRow - rowLimit + 1),
    Math.max(0, rows.length - rowLimit),
  );
  const activeLine = rows[activeRow];

  const changeDraft = (
    change: (current: Draft) => Draft,
    reason: DraftChangeReason = 'input',
  ) => {
    const current = draftRef.current;
    const changed = change(current);
    if (changed === current) {
      return;
    }
    draftRef.current = changed;
    setDraft(changed);
    onChange?.(changed.value, reason);
  };

  const submitDraft = () => {
    const submit = onSubmit;
    if (!submit || !active) {
      return;
    }
    const current = draftRef.current;
    if (clearOnSubmit) {
      changeDraft(() => createDraft(''), 'submit');
    }
    submit(current.value);
  };

  useInkInput((input, key) => {
    if (!active || key.eventType === 'release') {
      return;
    }
    if (key.escape) {
      onEscape?.();
      return;
    }
    if (key.super && input.toLowerCase() === 'c') {
      onCopy?.();
      return;
    }
    if (key.upArrow || key.downArrow) {
      if (onNavigate?.(key.upArrow ? 'up' : 'down')) {
        return;
      }
      if (!multiline) {
        return;
      }
      changeDraft(current => {
        const currentLayout = canLayout
          ? layoutInput(current.value, current.cursor, measuredWidth)
          : layout;
        const column = preferredColumn.current
          ?? currentLayout.activeColumn;
        const next = moveVerticalCursor(
          current,
          currentLayout,
          key.upArrow ? 'up' : 'down',
          column,
        );
        if (next !== current) {
          preferredColumn.current = column;
        }
        return next;
      });
      return;
    }
    preferredColumn.current = undefined;
    if (key.return) {
      if ((key.shift || key.meta) && multiline) {
        changeDraft(current => editInput(current, '\n'));
        return;
      }
      submitDraft();
      return;
    }
    const parts = input.split(/\r\n?/u);
    if (parts.length > 1) {
      for (const [index, part] of parts.entries()) {
        if (part) {
          changeDraft(current => editInput(current, part, key));
        }
        if (index < parts.length - 1) {
          submitDraft();
        }
      }
      return;
    }

    changeDraft(current => editInput(current, input, key));
  }, { isActive: active });

  usePaste(text => {
    preferredColumn.current = undefined;
    const pasted = multiline ? text : text.replace(/\r\n?|\n/gu, '');
    changeDraft(current => editInput(current, pasted));
  }, { isActive: active });

  setCursorPosition(active && activeLine ? {
    x: origin.x + stringWidth(
      activeLine.text.slice(0, activeLine.cursor)
    ),
    y: origin.y + activeRow - start,
  } : undefined);

  const contentColor = draft.value
    ? theme.colors.text.primary
    : theme.colors.text.secondary;
  const marker = typeof prefix === 'string' ? (
    <Text color={prefixColor ?? theme.colors.text.secondary}>
      {prefix}
    </Text>
  ) : prefix;

  return (
    <Box
      width='100%'
      paddingX={paddingX}
      paddingY={paddingY}
      marginTop={marginTop}
      marginBottom={marginBottom}
      flexShrink={0}
      flexDirection='column'
    >
      <Box alignItems='flex-start' flexDirection='row'>
        {prefix === undefined ? null : (
          <Box width={prefixWidth} flexShrink={0}>
            {marker}
          </Box>
        )}
        <Box
          ref={ref}
          flexDirection='column'
          flexGrow={1}
          flexBasis={0}
          minWidth={0}
        >
          {rows.slice(start, start + rowLimit).map((line, index) => (
            <Text
              key={index}
              color={contentColor}
              wrap='truncate-end'
            >
              {line.text || ' '}
            </Text>
          ))}
        </Box>
      </Box>
    </Box>
  );
}
