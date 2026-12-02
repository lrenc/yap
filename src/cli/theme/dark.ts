import { palette } from './palette.ts';
import type { Theme } from './types.ts';

export const darkTheme = {
  colors: {
    text: {
      primary: palette.logoWhite,
      secondary: palette.gray500,
      muted: palette.gray600,
    },
    feedback: {
      info: palette.gray500,
      warning: palette.yellow,
      error: palette.red,
    },
    surface: {
      composer: palette.gray800,
      userMessage: palette.gray800,
    },
    role: {
      userPrompt: palette.gray500,
      agent: palette.logoBlue,
      path: palette.logoGreen,
      refusal: palette.yellow,
      activity: palette.gray600,
    },
    selection: {
      active: palette.logoBlue,
      label: palette.gray400,
      detail: palette.gray600,
      checked: palette.logoBlue,
    },
    markdown: {
      heading: palette.logoBlue,
      subheading: palette.logoBlueLight,
      link: palette.logoBlue,
      cursor: palette.logoBlue,
      strong: palette.yellow,
      inlineCode: palette.yellow,
      inlineCodeBackground: palette.gray900,
      codeText: palette.logoWhite,
      codeBackground: palette.gray900,
      treeBranch: palette.logoBlueMuted,
      tableHeaderRule: palette.logoBlueMuted,
      tableRowRule: palette.gray700,
      tableColumnRule: palette.logoBlueMuted,
    },
    brand: {
      logo: {
        red: palette.logoRed,
        green: palette.logoGreen,
        blue: palette.logoBlue,
        white: palette.logoWhite,
        black: palette.logoBlack,
      },
    },
  },
} satisfies Theme;
