import { describe, expect, test } from 'bun:test';
import { Text } from 'ink';
import { render } from 'ink-testing-library';
import { darkTheme, lightTheme, ThemeProvider, useTheme } from '@/cli/theme/index.ts';
import { palette } from '@/cli/theme/palette.ts';
import type { Theme } from '@/cli/theme/index.ts';

function PrimaryColor() {
  const theme = useTheme();
  return <Text>{theme.colors.text.primary}</Text>;
}

describe('ThemeProvider', () => {
  test('provides the dark theme by default', () => {
    const output = render(
      <ThemeProvider>
        <PrimaryColor />
      </ThemeProvider>,
    ).lastFrame();

    expect(output).toContain(darkTheme.colors.text.primary);
  });

  test('provides a complete custom theme', () => {
    const theme: Theme = structuredClone(darkTheme);
    theme.colors.text.primary = '#123456';
    const output = render(
      <ThemeProvider theme={theme}>
        <PrimaryColor />
      </ThemeProvider>,
    ).lastFrame();

    expect(output).toContain('#123456');
  });

  test('defines coordinated light and dark surfaces', () => {
    expect(lightTheme.colors.surface.composer).toBe('#EEF1F4');
    expect(darkTheme.colors.surface.composer).toBe('#373B43');
    expect(lightTheme.colors.surface.composer)
      .not.toBe(darkTheme.colors.surface.composer);
    expect(lightTheme.colors.text.primary)
      .not.toBe(darkTheme.colors.text.primary);
  });

  test('keeps supporting text readable on themed surfaces', () => {
    expect(contrast(
      lightTheme.colors.text.muted,
      lightTheme.colors.surface.composer,
    )).toBeGreaterThanOrEqual(4.5);
    expect(contrast(
      darkTheme.colors.text.muted,
      darkTheme.colors.surface.composer,
    )).toBeGreaterThanOrEqual(4.5);
    expect(contrast(
      darkTheme.colors.feedback.error,
      darkTheme.colors.surface.composer,
    )).toBeGreaterThanOrEqual(4.5);
    expect(contrast(
      lightTheme.colors.role.path,
      lightTheme.colors.surface.composer,
    )).toBeGreaterThanOrEqual(4.5);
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

function contrast(foreground: string, background: string): number {
  const first = luminance(foreground);
  const second = luminance(background);
  return (Math.max(first, second) + 0.05)
    / (Math.min(first, second) + 0.05);
}

function luminance(color: string): number {
  const channels = color.slice(1).match(/../gu) ?? [];
  const [red, green, blue] = channels.map(value => {
    const channel = Number.parseInt(value, 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (red ?? 0)
    + 0.7152 * (green ?? 0)
    + 0.0722 * (blue ?? 0);
}
