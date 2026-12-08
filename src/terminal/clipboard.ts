import { spawn } from 'node:child_process';
import {
  getPlatform,
  hasWaylandDisplay,
  hasX11Display,
  isTermux,
} from '@/utils/env.ts';

type ClipboardRunner = (
  command: string,
  args: readonly string[],
  text: string,
) => Promise<boolean>;

interface CopyOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  run?: ClipboardRunner;
  write?: (text: string) => boolean;
}

export async function copyToClipboard(
  text: string,
  options: CopyOptions = {},
) {
  const platform = options.platform ?? getPlatform();
  const env = options.env ?? process.env;
  const run = options.run ?? runClipboardCommand;
  const write = options.write ?? (value => process.stdout.write(value));
  for (const [command, args] of commands(platform, env)) {
    if (await run(command, args, text)) {
      return;
    }
  }
  const encoded = Buffer.from(text).toString('base64');
  write(`\x1b]52;c;${encoded}\x07`);
}

function commands(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): [string, string[]][] {
  if (platform === 'darwin') {
    return [['pbcopy', []]];
  }
  if (platform === 'win32') {
    return [['clip', []]];
  }
  const available: [string, string[]][] = [];
  if (isTermux(env)) {
    available.push(['termux-clipboard-set', []]);
  }
  if (hasWaylandDisplay(env)) {
    available.push(['wl-copy', ['--type', 'text/plain']]);
  }
  if (hasX11Display(env)) {
    available.push(
      ['xclip', ['-selection', 'clipboard']],
      ['xsel', ['--clipboard', '--input']],
    );
  }
  return available;
}

function runClipboardCommand(
  command: string,
  args: readonly string[],
  text: string,
) {
  return new Promise(resolve => {
    let settled = false;
    const finish = (copied: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(copied);
    };
    const child = spawn(command, [...args], {
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(false);
    }, 3000);
    timer.unref();
    child.once('error', () => finish(false));
    child.once('close', code => finish(code === 0));
    child.stdin.on('error', () => {});
    child.stdin.end(text);
  });
}
