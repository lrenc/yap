export type ThemeKind = 'light' | 'dark';

interface Rgb {
  red: number;
  green: number;
  blue: number;
}

const QUERY = '\x1b]11;?\x1b\\';
const RESPONSE = /\x1b\]11;([^\x07\x1b]+)(?:\x07|\x1b\\)/u;
const DEFAULT_TIMEOUT_MS = 80;

/**
 * 尽力根据终端背景选择主题；无法识别时返回 undefined。
 */
export async function detectTheme(
  input: NodeJS.ReadStream,
  output: NodeJS.WriteStream,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ThemeKind | undefined> {
  if (env.TERM === 'dumb') {
    return undefined;
  }
  return new Promise(resolve => {
    let data = '';
    let finished = false;
    const finish = () => {
      if (finished) {
        return;
      }
      finished = true;
      clearTimeout(timer);
      input.off('data', onData);
      input.pause();
      const remainder = stripResponse(data);
      if (remainder) {
        input.unshift(Buffer.from(remainder));
      }
      resolve(
        parseBackground(data)
        ?? parseColorFgBg(env.COLORFGBG),
      );
    };
    const onData = (chunk: Buffer | string) => {
      data += chunk.toString();
    };
    const timer = setTimeout(finish, timeoutMs);
    timer.unref();
    input.on('data', onData);
    input.resume();
    output.write(QUERY);
  });
}

function stripResponse(value: string): string {
  const withoutResponse = value.replace(RESPONSE, '');
  const partial = withoutResponse.indexOf('\x1b]');
  return partial === -1
    ? withoutResponse
    : withoutResponse.slice(0, partial);
}

export function parseBackground(
  value: string,
): ThemeKind | undefined {
  const match = RESPONSE.exec(value);
  const color = parseColor(match?.[1] ?? '');
  return color ? classify(color) : undefined;
}

export function parseColorFgBg(
  value: string | undefined,
): ThemeKind | undefined {
  const background = Number.parseInt(value?.split(';').at(-1) ?? '', 10);
  if (!Number.isInteger(background) || background < 0 || background > 15) {
    return undefined;
  }
  return background === 7 || background >= 9
    ? 'light'
    : 'dark';
}

function parseColor(value: string): Rgb | undefined {
  const rgb = /^rgb:([0-9a-f]{1,4})\/([0-9a-f]{1,4})\/([0-9a-f]{1,4})$/iu
    .exec(value.trim());
  if (rgb) {
    return {
      red: scaleHex(rgb[1] ?? ''),
      green: scaleHex(rgb[2] ?? ''),
      blue: scaleHex(rgb[3] ?? ''),
    };
  }
  const hex = /^#([0-9a-f]{6})$/iu.exec(value.trim());
  if (!hex?.[1]) {
    return undefined;
  }
  return {
    red: Number.parseInt(hex[1].slice(0, 2), 16),
    green: Number.parseInt(hex[1].slice(2, 4), 16),
    blue: Number.parseInt(hex[1].slice(4, 6), 16),
  };
}

function scaleHex(value: string): number {
  if (value.length <= 2) {
    return Number.parseInt(value.padEnd(2, value.at(-1) ?? '0'), 16);
  }
  return Number.parseInt(value.slice(0, 2), 16);
}

function classify(color: Rgb): ThemeKind {
  const [red, green, blue] = [color.red, color.green, color.blue]
    .map(value => {
      const channel = value / 255;
      return channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4;
    });
  const luminance = 0.2126 * (red ?? 0)
    + 0.7152 * (green ?? 0)
    + 0.0722 * (blue ?? 0);
  return luminance > 0.35 ? 'light' : 'dark';
}
