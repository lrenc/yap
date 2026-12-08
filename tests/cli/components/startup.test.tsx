import { afterEach, describe, expect, test } from 'bun:test';
import { render } from 'ink-testing-library';
import packageJson from '@package.json' with { type: 'json' };
import StartUp from '@/cli/components/startup/index.tsx';
import { ThemeProvider } from '@/cli/theme/index.ts';

const previousTerm = process.env.TERM;
const previousProgram = process.env.TERM_PROGRAM;
const previousForceColor = process.env.FORCE_COLOR;

afterEach(() => {
  restore('TERM', previousTerm);
  restore('TERM_PROGRAM', previousProgram);
  restore('FORCE_COLOR', previousForceColor);
});

describe('StartUp', () => {
  test('renders the version and interaction hints in a modern terminal', () => {
    process.env.TERM = 'xterm-256color';
    process.env.TERM_PROGRAM = 'iTerm.app';
    const output = frame();

    expect(output).toContain(`v${packageJson.version}`);
    expect(output).toContain('/ commands · Enter send · Ctrl+C exit');
    expect(output).not.toContain('Drag text to copy');
    expect(output).not.toContain('recommended terminal');
  });

  test('recommends a better terminal for Apple Terminal', () => {
    process.env.TERM = 'xterm-256color';
    process.env.TERM_PROGRAM = 'Apple_Terminal';
    const output = frame();

    expect(output).toContain('For a better experience');
    expect(output).toContain('iTerm2 or Ghostty');
  });

  test('recommends a better terminal for dumb terminals', () => {
    process.env.TERM = 'dumb';
    process.env.TERM_PROGRAM = 'iTerm.app';
    const output = frame();

    expect(output).toContain('For a better experience');
  });

  test('renders a persistent tool warning in startup content', () => {
    const output = frame('Missing ripgrep for search_content; restart later.');

    expect(output).toContain('Missing ripgrep for search_content');
  });
});

function frame(warning?: string | null): string {
  return render(
    <ThemeProvider>
      <StartUp warning={warning ?? null} />
    </ThemeProvider>,
  ).lastFrame() ?? '';
}

function restore(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
