import { describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)), 'src');
const forbidden = [
  '../agent/',
  '../app/',
  '../cli/',
  '../model/',
  '../prompt/',
  '../settings/',
];

async function sourceFiles(directory: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await sourceFiles(path));
    } else if (entry.name.endsWith('.ts')) {
      files.push(path);
    }
  }
  return files;
}

describe('tool boundaries', () => {
  test('tools do not depend on higher application layers', async () => {
    const violations: string[] = [];
    for (const path of await sourceFiles(join(root, 'tools'))) {
      const source = await fs.readFile(path, 'utf8');
      for (const dependency of forbidden) {
        if (source.includes(`'${dependency}`)) {
          violations.push(`${path}: ${dependency}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
