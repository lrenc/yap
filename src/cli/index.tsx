import { render } from 'ink';
import {
  createMouseInput,
  detectTheme,
  DISABLE_MOUSE,
  ENABLE_MOUSE,
  ScreenStream,
  TextSelection,
} from '@/terminal/index.ts';
import { isSshSession } from '@/utils/env.ts';
import { resolveTheme, ThemeProvider } from './theme/index.ts';
import Ui from './ui.tsx';

const ENTER_ALT_SCREEN = '\x1b[?1049h\x1b[H';
const EXIT_ALT_SCREEN = '\x1b[?1049l';

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error('Please run Yap in an interactive terminal.');
  process.exitCode = 1;
} else {
  try {
    await start();
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : 'Cannot start Yap.',
    );
    process.exitCode = 1;
  }
}

async function start() {
  process.stdin.setRawMode(true);
  const kind = await detectTheme(
    process.stdin,
    process.stdout,
  );
  const theme = resolveTheme(kind);
  const mouse = createMouseInput(process.stdin);
  const selection = new TextSelection();
  const screen = new ScreenStream(process.stdout, selection);
  process.stdout.write(ENABLE_MOUSE);
  process.stdout.write(ENTER_ALT_SCREEN);
  try {
    const ui = render(
      <ThemeProvider theme={theme}>
        <Ui
          selection={selection}
          wheelEvents={mouse.events}
        />
      </ThemeProvider>,
      {
        stdin: mouse.stdin,
        stdout: screen,
        interactive: true,
        kittyKeyboard: { mode: 'auto' },
        maxFps: isSshSession() ? 30 : 60,
      },
    );
    const stop = () => {
      ui.unmount();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    process.once('SIGHUP', stop);
    try {
      await ui.waitUntilExit();
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      process.off('SIGHUP', stop);
    }
  } finally {
    process.stdout.write(DISABLE_MOUSE);
    process.stdout.write(EXIT_ALT_SCREEN);
    mouse.dispose();
    screen.dispose();
    process.stdin.setRawMode(false);
  }
}
