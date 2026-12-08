import { describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)), 'src');
const forbidden = [
  "'@/app/",
  "'@/agent/",
  "'@/cli/",
  "'@/run/",
  "'../app/",
  "'../agent/",
  "'../cli/",
  "'../run/",
];

describe('terminal boundaries', () => {
  test('terminal infrastructure does not depend on the application or UI', async () => {
    const violations: string[] = [];
    for (const file of await fs.readdir(join(root, 'terminal'))) {
      if (!file.endsWith('.ts')) {
        continue;
      }
      const source = await fs.readFile(join(root, 'terminal', file), 'utf8');
      for (const dependency of forbidden) {
        if (source.includes(dependency)) {
          violations.push(`${file}: ${dependency}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
