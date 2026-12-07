import { OUTPUT_SPACING } from '@/cli/components/spacing.ts';

export function blockSpacing(compact: boolean) {
  if (compact) {
    return {};
  }
  return { ...OUTPUT_SPACING };
}
