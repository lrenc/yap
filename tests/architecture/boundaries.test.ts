import { describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)), 'src');

async function sourceFiles(directory: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await sourceFiles(path));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      files.push(path);
    }
  }
  return files;
}

async function importsFrom(
  directory: string,
  patterns: readonly string[],
): Promise<string[]> {
  const violations: string[] = [];
  for (const path of await sourceFiles(directory)) {
    const source = await fs.readFile(path, 'utf8');
    for (const pattern of patterns) {
      if (source.includes(pattern)) {
        violations.push(`${path}: ${pattern}`);
      }
    }
  }
  return violations;
}

async function runtimeExportsFromTypeModules(): Promise<string[]> {
  const violations: string[] = [];
  for (const path of await sourceFiles(root)) {
    if (!path.endsWith('/types.ts')) {
      continue;
    }
    const source = await fs.readFile(path, 'utf8');
    if (
      /export\s*\{/u.test(source)
      || /export\s+(?:const|let|var|function|class|enum|default)\b/u.test(source)
    ) {
      violations.push(path);
    }
  }
  return violations;
}

describe('module boundaries', () => {
  test('App does not depend on concrete Agent implementations', async () => {
    expect(await importsFrom(join(root, 'app'), [
      '../agent/settings/',
      '../agent/session/',
      '../agent/run/run.ts',
    ])).toEqual([]);
  });

  test('CLI does not bypass App for Session state', async () => {
    expect(await importsFrom(join(root, 'cli'), [
      'agent/settings/',
      '../agent/session/',
      '../../agent/session/',
      '../../../agent/session/',
    ])).toEqual([]);
  });

  test('Session does not depend on App', async () => {
    expect(await importsFrom(join(root, 'agent/session'), [
      '../../app/',
    ])).toEqual([]);
  });

  test('Token usage does not depend on Agent, App, or clients', async () => {
    expect(await importsFrom(join(root, 'context/usage'), [
      '../../agent/',
      '../../app/',
      '../../model/api/responses/client.ts',
    ])).toEqual([]);
  });

  test('only Agent constructs production Sessions', async () => {
    const constructions: string[] = [];
    for (const path of await sourceFiles(root)) {
      if (path === join(root, 'agent/agent.ts')) {
        continue;
      }
      const source = await fs.readFile(path, 'utf8');
      if (source.includes('new Session(')) {
        constructions.push(path);
      }
    }
    expect(constructions).toEqual([]);
  });

  test('model catalog and provider registry live under Model', async () => {
    for (const path of [
      'app/models.ts',
      'app/providers.ts',
      'app/clients.ts',
      'app/settings',
      'agent/models.ts',
      'agent/providers.ts',
      'model/provider',
    ]) {
      await expect(fs.stat(join(root, path))).rejects.toBeInstanceOf(Error);
    }
    expect(dirname(join(root, 'model/catalog.ts'))).toBe(join(root, 'model'));
    expect(dirname(join(root, 'model/registry.ts'))).toBe(join(root, 'model'));
    expect(dirname(join(root, 'model/api/responses/client.ts')))
      .toBe(join(root, 'model/api/responses'));
  });

  test('type modules do not export runtime values or re-exports', async () => {
    expect(await runtimeExportsFromTypeModules()).toEqual([]);
  });
});
