import type { Panel } from './types.ts';

export const commands = [
  {
    name: '/config',
    text: 'Open configuration settings',
  },
  {
    name: '/model',
    text: 'Select a model',
  },
  {
    name: '/new',
    text: 'Start a new chat',
  },
  {
    name: '/prompt',
    text: 'Manage Prompts',
  },
  {
    name: '/tools',
    text: 'Manage tools',
  },
] as const;

export type Name = (typeof commands)[number]['name'];
export type Command = (typeof commands)[number];

export type Input =
  | {
    type: 'command';
    name: Name;
  }
  | {
    type: 'message';
    text: string;
  };

const names = new Set<string>(commands.map(item => item.name));
const panels: Partial<Record<Name, Panel>> = {
  '/model': { type: 'model' },
  '/config': { type: 'config' },
  '/prompt': { type: 'prompt' },
  '/tools': { type: 'tools' },
};

export function parse(raw: string): Input {
  const text = raw.trimEnd();
  if (names.has(text)) {
    return {
      type: 'command',
      name: text as Name,
    };
  }
  return {
    type: 'message',
    text: raw.startsWith('//') ? raw.slice(1) : raw,
  };
}

export function panel(name: Name): Panel | null {
  return panels[name] ?? null;
}

export function isCommandPrefix(value: string): boolean {
  return value.startsWith('/')
    && !value.startsWith('//')
    && !/\s/u.test(value);
}

export function match(value: string): Command[] {
  if (!isCommandPrefix(value)) {
    return [];
  }
  return commands.filter(item => item.name.startsWith(value));
}
