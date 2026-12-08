import { darkTheme } from './dark.ts';
import { lightTheme } from './light.ts';
import { parseColorFgBg, type ThemeKind } from '@/terminal/index.ts';
import type { Theme } from './types.ts';

export function resolveTheme(
  kind: ThemeKind | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Theme {
  const resolved = kind
    ?? parseColorFgBg(env.COLORFGBG);
  return resolved === 'light' ? lightTheme : darkTheme;
}
