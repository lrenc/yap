import { darkTheme } from './dark.ts';
import { parseColorFgBg } from './detect.ts';
import { lightTheme } from './light.ts';
import type { ThemeKind } from './detect.ts';
import type { Theme } from './types.ts';

export function resolveTheme(
  kind: ThemeKind | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Theme {
  const resolved = kind
    ?? parseColorFgBg(env.COLORFGBG);
  return resolved === 'light' ? lightTheme : darkTheme;
}
