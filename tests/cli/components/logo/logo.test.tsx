import { afterEach, describe, expect, test } from 'bun:test';
import { render } from 'ink-testing-library';
import LogoCell from '@/cli/components/logo/cell.tsx';
import Logo from '@/cli/components/logo/index.tsx';
import { ThemeProvider } from '@/cli/theme/index.ts';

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

  afterEach(() => {
    if (previousForceColor === undefined) {
      delete process.env.FORCE_COLOR;
    } else {
      process.env.FORCE_COLOR = previousForceColor;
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
});
