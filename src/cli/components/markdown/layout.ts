import { OUTPUT_SPACING } from '../spacing.ts';

export function blockSpacing(compact: boolean): {
  paddingLeft?: number;
  paddingRight?: number;
} {
  if (compact) {
    return {};
  }
  return { ...OUTPUT_SPACING };
}
