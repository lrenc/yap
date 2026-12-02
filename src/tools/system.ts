import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import type { Tool } from './types.ts';

const WINDOWS_EXTENSIONS = ['.COM', '.EXE', '.BAT', '.CMD'];

export interface ToolRequirementIssue {
  command: string;
  name?: string;
  tools: readonly string[];
}

/**
 * 查找当前启用工具中缺失的系统命令
 */
export async function checkToolRequirements(
  tools: readonly Tool[],
): Promise<ToolRequirementIssue[]> {
  const requirements = groupRequirements(tools);
  const missing = await Promise.all(
    requirements.map(async requirement => ({
      requirement,
      available: await commandAvailable(requirement.command),
    })),
  );
  return missing
    .filter(item => !item.available)
    .map(({ requirement }) => requirement);
}

function groupRequirements(
  tools: readonly Tool[],
): ToolRequirementIssue[] {
  const grouped = new Map<string, {
    name?: string;
    tools: Set<string>;
  }>();
  for (const tool of tools) {
    for (const requirement of tool.requirements ?? []) {
      const item = grouped.get(requirement.command) ?? {
        tools: new Set<string>(),
      };
      if (item.name === undefined && requirement.name !== undefined) {
        item.name = requirement.name;
      }
      item.tools.add(tool.name);
      grouped.set(requirement.command, item);
    }
  }
  return [...grouped]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([command, item]) => ({
      command,
      ...(item.name === undefined ? {} : { name: item.name }),
      tools: [...item.tools].sort(),
    }));
}

async function commandAvailable(command: string): Promise<boolean> {
  if (isAbsolute(command) || command.includes('/') || command.includes('\\')) {
    return executable(command);
  }
  const directories = (process.env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean);
  for (const directory of directories) {
    if (await executable(join(directory, command))) {
      return true;
    }
  }
  return false;
}

async function executable(path: string): Promise<boolean> {
  const candidates = process.platform === 'win32'
    ? windowsCandidates(path)
    : [path];
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return true;
    } catch {}
  }
  return false;
}

function windowsCandidates(path: string): string[] {
  const extensions = (process.env.PATHEXT ?? '')
    .split(';')
    .filter(Boolean);
  const values = extensions.length > 0 ? extensions : WINDOWS_EXTENSIONS;
  return [path, ...values.map(extension => `${path}${extension}`)];
}
