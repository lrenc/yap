import { describe, expect, test } from 'bun:test';
import { Text } from 'ink';
import { render } from 'ink-testing-library';
import {
  darkTheme,
  ThemeProvider,
  useTheme,
  type Theme,
} from '@/cli/theme/index.ts';
import { palette } from '@/cli/theme/palette.ts';

function ColorName() {
  const theme = useTheme();
  return <Text>{theme.colors.text.primary}</Text>;
}

describe('ThemeProvider', () => {
  test('provides the dark theme by default', () => {
    const output = render(
      <ThemeProvider>
        <ColorName />
      </ThemeProvider>,
    ).lastFrame();

    expect(output).toContain(darkTheme.colors.text.primary);
  });

  test('provides a complete custom theme', () => {
    const theme: Theme = structuredClone(darkTheme);
    theme.colors.text.primary = '#123456';
    const output = render(
      <ThemeProvider theme={theme}>
        <ColorName />
      </ThemeProvider>,
    ).lastFrame();

    expect(output).toContain('#123456');
  });

  test('balances the logo blue family with yellow accents', () => {
    expect(darkTheme.colors.markdown.heading).toBe(palette.logoBlue);
    expect(darkTheme.colors.markdown.subheading).toBe(
      palette.logoBlueLight,
    );
    expect(darkTheme.colors.markdown.link).toBe(palette.logoBlue);
    expect(darkTheme.colors.markdown.cursor).toBe(palette.logoBlue);
    expect(darkTheme.colors.markdown.strong).toBe(palette.yellow);
    expect(darkTheme.colors.markdown.inlineCode).toBe(palette.yellow);
    expect(darkTheme.colors.markdown.codeText).toBe(
      palette.logoWhite,
    );
    expect(darkTheme.colors.markdown.treeBranch).toBe(
      palette.logoBlueMuted,
    );
  });
});
