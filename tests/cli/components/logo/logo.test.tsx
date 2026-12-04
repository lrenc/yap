import { afterEach, describe, expect, test } from 'bun:test';
import { render } from 'ink-testing-library';
import LogoCell from '@/cli/components/logo/cell.tsx';
import Logo, {
  LOGO_PALETTE,
} from '@/cli/components/logo/index.tsx';
import {
  darkTheme,
  lightTheme,
  ThemeProvider,
} from '@/cli/theme/index.ts';

const palette = {
  R: 'red',
  G: 'green',
  B: 'blue',
  W: 'white',
  K: 'black',
} as const;

function frame(element: React.ReactNode): string {
  return render(
    <ThemeProvider>
      {element}
    </ThemeProvider>,
  ).lastFrame() ?? '';
}

describe('LogoCell', () => {
  test('renders matching colors as a full block', () => {
    expect(frame(
      <LogoCell
        top='B'
        bottom='B'
        colored
        palette={palette}
      />,
    )).toContain('█');
  });

  test('renders mismatched colors with separate foreground and background', () => {
    expect(frame(
      <LogoCell
        top='B'
        bottom='G'
        colored
        palette={palette}
      />,
    )).toContain('▀');
  });

  test('renders upper and lower half blocks independently', () => {
    expect(frame(
      <LogoCell
        top='W'
        bottom='.'
        colored
        palette={palette}
      />,
    )).toContain('▀');
    expect(frame(
      <LogoCell
        top='.'
        bottom='G'
        colored
        palette={palette}
      />,
    )).toContain('▄');
  });

  test('suppresses black pixels when color is disabled', () => {
    expect(frame(
      <LogoCell
        top='K'
        bottom='K'
        colored={false}
        palette={palette}
      />,
    )).toBe('');
    expect(frame(
      <LogoCell
        top='W'
        bottom='K'
        colored={false}
        palette={palette}
      />,
    )).toContain('▀');
  });
});

describe('Logo', () => {
  const previousForceColor = process.env.FORCE_COLOR;
  const previousNoColor = process.env.NO_COLOR;

  afterEach(() => {
    if (previousForceColor === undefined) {
      delete process.env.FORCE_COLOR;
    } else {
      process.env.FORCE_COLOR = previousForceColor;
    }
    if (previousNoColor === undefined) {
      delete process.env.NO_COLOR;
    } else {
      process.env.NO_COLOR = previousNoColor;
    }
  });

  test('renders the complete three-row mark without color', () => {
    process.env.FORCE_COLOR = '0';
    const output = frame(<Logo />);

    expect(output.split('\n')).toHaveLength(3);
    expect(output).toContain('█');
    expect(output).toContain('▀');
    expect(output).toContain('▄');
  });

  test('uses fixed colors regardless of the UI theme', () => {
    process.env.FORCE_COLOR = '3';
    delete process.env.NO_COLOR;
    const dark = render(
      <ThemeProvider theme={darkTheme}>
        <Logo />
      </ThemeProvider>,
    ).lastFrame();
    const light = render(
      <ThemeProvider theme={lightTheme}>
        <Logo />
      </ThemeProvider>,
    ).lastFrame();

    expect(light).toBe(dark);
    expect(LOGO_PALETTE).toEqual({
      R: '#E18B91',
      G: '#8FBC9B',
      B: '#86AAD6',
      W: '#E7E4DC',
      K: '#27303B',
    });
  });
});
