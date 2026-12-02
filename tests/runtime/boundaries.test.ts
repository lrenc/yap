import { describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)), 'src');

async function sources(directory: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await sources(path));
    } else if (entry.name.endsWith('.ts')) {
      files.push(path);
    }
  }
  return files;
}

describe('runtime boundaries', () => {
  test('runtime layers do not depend on UI', async () => {
    const violations: string[] = [];
    for (const directory of ['agent', 'session', 'run']) {
      for (const path of await sources(join(root, directory))) {
        const source = await fs.readFile(path, 'utf8');
        if (source.includes("'../app/") || source.includes("'../cli/")) {
          violations.push(path);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  test('lower runtime layers do not depend on Agent', async () => {
    for (const directory of ['run', 'session']) {
      for (const path of await sources(join(root, directory))) {
        const source = await fs.readFile(path, 'utf8');
        expect(source).not.toContain("'../agent/");
      }
    }
  });
});
