import type { Theme } from './types.ts';

export const lightTheme = {
  colors: {
    text: {
      primary: '#252A33',
      secondary: '#596273',
      muted: '#626A77',
    },
    feedback: {
      info: '#596273',
      warning: '#8A5A00',
      error: '#B33A46',
    },
    surface: {
      composer: '#EEF1F4',
      userMessage: '#EEF1F4',
    },
    role: {
      userPrompt: '#596273',
      agent: '#3F6E9F',
      path: '#3D7752',
      refusal: '#8A5A00',
      activity: '#626A77',
    },
    selection: {
      active: '#3F6E9F',
      label: '#596273',
      detail: '#626A77',
      checked: '#3D7752',
    },
    markdown: {
      heading: '#3F6E9F',
      subheading: '#446F96',
      link: '#3F6E9F',
      cursor: '#3F6E9F',
      strong: '#8A5A00',
      inlineCode: '#8A5A00',
      inlineCodeBackground: '#E2E6EA',
      codeText: '#252A33',
      codeBackground: '#F2F4F6',
      treeBranch: '#5F6B7A',
      tableHeaderRule: '#5F6B7A',
      tableRowRule: '#CBD2DA',
      tableColumnRule: '#5F6B7A',
    },
  },
} satisfies Theme;
