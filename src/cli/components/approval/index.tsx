import { useCallback } from 'react';
import { Box, Text } from 'ink';
import { OUTPUT_SPACING } from '@/cli/components/spacing.ts';
import { Scroller } from '@/cli/components/scroller/index.tsx';
import { sanitizeText } from '@/cli/sanitize.ts';
import { useTheme } from '@/cli/theme/index.ts';
import type { EventEmitter } from 'node:events';
import type { ScrollPosition } from '@/cli/components/scroller/index.tsx';
import type { ApprovalRequest } from '@/app/types.ts';

export default function Approval({
  request,
  cwd,
  maxRows = 8,
  wheelEvents,
  canApprove,
  onReviewStateChange,
}: {
  request: ApprovalRequest;
  cwd: string;
  maxRows?: number;
  wheelEvents?: EventEmitter | undefined;
  canApprove: boolean;
  onReviewStateChange?: (canApprove: boolean) => void;
}) {
  const theme = useTheme();
  const commandRows = Math.max(1, Math.floor(maxRows));
  const updatePosition = useCallback((position: ScrollPosition) => {
    const next = !position.overflow || position.atEnd;
    onReviewStateChange?.(next);
  }, [onReviewStateChange]);

  return (
    <Box
      {...OUTPUT_SPACING}
      flexDirection='column'
    >
      <Text color={theme.colors.text.primary}>
        {sanitizeText(request.title)}
        {canApprove ? null : (
          <Text color={theme.colors.text.muted}>
            {'  '}Scroll to end to approve
          </Text>
        )}
      </Text>
      <Box maxHeight={commandRows} overflow='hidden'>
        <Scroller
          maxHeight={commandRows}
          initialFollowing={false}
          wheelEvents={wheelEvents}
          onPositionChange={updatePosition}
        >
          <Text wrap='wrap'>
            {request.detail ? (
              <Text color={theme.colors.role.agent}>
                {sanitizeText(request.detail, true)}
              </Text>
            ) : null}
            <Text color={theme.colors.text.muted}> · </Text>
            <Text color={theme.colors.feedback.warning}>
              {sanitizeText(cwd)}
            </Text>
          </Text>
        </Scroller>
      </Box>
      <Text color={theme.colors.text.muted}>
        PgUp/PgDn scroll command
      </Text>
    </Box>
  );
}
