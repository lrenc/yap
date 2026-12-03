import { Fragment, memo } from 'react';
import { Box, Text } from 'ink';
import { MarkdownBlockView } from './block.tsx';
import { MarkdownCursor } from './cursor.tsx';
import { blockSpacing } from './layout.ts';
import { useMarkdown } from '@/cli/hooks/useMarkdown.ts';
import type { MarkdownBlock } from './types.ts';

interface MarkdownMessageProps {
  messageId: string;
  source: string;
  streaming?: boolean;
  color?: string | undefined;
}

export const MarkdownMessage = memo(function MarkdownMessage({
  messageId,
  source,
  streaming = false,
  color,
}: MarkdownMessageProps) {
  const blocks = useMarkdown(source, streaming);
  return (
    <MarkdownBlocks
      messageId={messageId}
      blocks={blocks}
      streaming={streaming}
      color={color}
    />
  );
});

const MarkdownBlocks = memo(function MarkdownBlocks({
  messageId,
  blocks,
  streaming,
  color,
}: {
  messageId: string;
  blocks: readonly MarkdownBlock[];
  streaming: boolean;
  color?: string | undefined;
}) {
  if (blocks.length === 0) {
    if (!streaming) {
      return null;
    }
    return (
      <Box {...blockSpacing(false)}>
        <MarkdownCursor />
      </Box>
    );
  }

  return (
    <Box flexDirection='column'>
      {blocks.map((block, index) => (
        <Fragment key={`${messageId}:block:${index}`}>
          {index > 0 ? <Text> </Text> : null}
          <MarkdownBlockView
            block={block}
            color={color}
            trailing={streaming && index === blocks.length - 1}
          />
        </Fragment>
      ))}
    </Box>
  );
});
