import { EventEmitter } from 'node:events';
import { Transform } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';

export const ENABLE_MOUSE = '\x1b[?1000h\x1b[?1002h\x1b[?1006h';
export const DISABLE_MOUSE =
  '\x1b[?1006l\x1b[?1002l\x1b[?1000l';

const MOUSE_SEQUENCE =
  /\x1b\[<(\d+);(\d+);(\d+)([Mm])|\x1b\[M([\s\S])([\s\S])([\s\S])/gu;
const PARTIAL_MOUSE = /\x1b(?:\[(?:<[\d;]*|M[\s\S]{0,3})?)?$/u;

const PENDING_TIMEOUT_MS = 20;

export type MouseButton = 'left' | 'middle' | 'right' | 'none';

export interface MouseEvent {
  type: 'press' | 'drag' | 'release' | 'wheel';
  button: MouseButton;
  x: number;
  y: number;
}

interface FilteredMouseInput {
  text: string;
  pending: string;
}

export function filterMouseInput(
  input: string,
  onWheel: (direction: -1 | 1) => void,
  onMouse: (event: MouseEvent) => void = () => {},
): FilteredMouseInput {
  const text: string[] = [];
  let index = 0;
  for (const match of input.matchAll(MOUSE_SEQUENCE)) {
    text.push(input.slice(index, match.index));
    const event = parseMouseEvent(match);

    if (event) {
      onMouse(event);
      if (event.type === 'wheel') {
        const button = match[1] === undefined
          ? (match[5]?.charCodeAt(0) ?? 0) - 32
          : Number(match[1]);
        const wheel = getWheel(button);
        if (wheel !== undefined) {
          onWheel(wheel);
        }
      }
    }
    index = match.index + match[0].length;
  }
  const tail = input.slice(index);
  const partial = tail.match(PARTIAL_MOUSE);
  return {
    text: text.join('') + (
      partial ? tail.slice(0, partial.index) : tail
    ),
    pending: partial?.[0] ?? '',
  };
}

function parseMouseEvent(
  match: RegExpMatchArray,
): MouseEvent | undefined {
  const sgr = match[1] !== undefined;
  const code = sgr
    ? Number(match[1])
    : (match[5]?.charCodeAt(0) ?? 0) - 32;
  const x = sgr
    ? Number(match[2]) - 1
    : (match[6]?.charCodeAt(0) ?? 0) - 33;
  const y = sgr
    ? Number(match[3]) - 1
    : (match[7]?.charCodeAt(0) ?? 0) - 33;
  const wheel = (code & 64) !== 0;
  const motion = (code & 32) !== 0;
  const release = sgr ? match[4] === 'm' : (code & 3) === 3;
  let type: MouseEvent['type'];
  if (wheel) {
    type = 'wheel';
  } else if (release) {
    type = 'release';
  } else if (motion) {
    type = 'drag';
  } else {
    type = 'press';
  }
  return {
    type,
    button: wheel ? 'none' : getButton(code),
    x,
    y,
  };
}

function getButton(code: number): MouseButton {
  const button = code & 3;
  if (button === 0) {
    return 'left';
  }
  if (button === 1) {
    return 'middle';
  }
  if (button === 2) {
    return 'right';
  }
  return 'none';
}

function getWheel(button: number): -1 | 1 | undefined {
  const verticalWheel = button & ~(4 | 8 | 16);
  if (verticalWheel === 64) {
    return -1;
  }
  if (verticalWheel === 65) {
    return 1;
  }
  return undefined;
}

export interface MouseInput {
  stdin: MouseStream;
  events: EventEmitter;
  dispose: () => void;
}

export interface MouseStream extends NodeJS.ReadableStream {
  isTTY: boolean;
  setRawMode(mode: boolean): MouseStream;
  ref(): MouseStream;
  unref(): MouseStream;
}

class MouseFilter extends Transform {
  isTTY: boolean;

  #source: NodeJS.ReadStream;
  #events = new EventEmitter();
  #decoder = new StringDecoder('utf8');

  #pending = '';
  #timer: NodeJS.Timeout | undefined;

  constructor(source: NodeJS.ReadStream) {
    super();
    this.#source = source;
    this.isTTY = source.isTTY;
  }

  get events(): EventEmitter {
    return this.#events;
  }

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.#clearTimer();
    const input = this.#pending + this.#decoder.write(chunk);
    const filtered = filterMouseInput(
      input,
      direction => {
        this.#events.emit('wheel', direction);
      },
      event => {
        this.#events.emit('mouse', event);
      },
    );
    this.#pending = filtered.pending;
    if (filtered.text) {
      this.push(filtered.text);
    }
    if (this.#pending) {
      this.#armTimer();
    }
    callback();
  }

  override _flush(callback: (error?: Error | null) => void): void {
    this.#clearTimer();
    const remaining = this.#pending + this.#decoder.end();
    this.#pending = '';
    if (remaining) {
      this.push(remaining);
    }
    callback();
  }

  setRawMode = (mode: boolean): this => {
    this.#source.setRawMode(mode);
    return this;
  };

  ref = (): this => {
    this.#source.ref();
    return this;
  };

  unref = (): this => {
    this.#source.unref();
    return this;
  };

  dispose(): void {
    this.#clearTimer();
    this.end();
  }

  #armTimer(): void {
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#flushPending();
    }, PENDING_TIMEOUT_MS);
    this.#timer.unref();
  }

  #clearTimer(): void {
    if (this.#timer !== undefined) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
  }

  #flushPending(): void {
    if (this.#pending) {
      this.push(this.#pending);
      this.#pending = '';
    }
  }
}

export function createMouseInput(source: NodeJS.ReadStream): MouseInput {
  const stdin = new MouseFilter(source);
  source.pipe(stdin);
  return {
    stdin,
    events: stdin.events,
    dispose: () => {
      source.unpipe(stdin);
      stdin.events.removeAllListeners();
      stdin.dispose();
    },
  };
}
