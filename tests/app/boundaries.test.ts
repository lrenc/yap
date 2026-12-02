import { expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)), 'src');

test('App emits events without depending on CLI state', async () => {
  for (const file of await fs.readdir(join(root, 'app'))) {
    if (!file.endsWith('.ts')) {
      continue;
    }
    const source = await fs.readFile(join(root, 'app', file), 'utf8');
    expect(source).not.toContain("'../cli/");
    expect(source).not.toContain('ChatState');
    expect(source).not.toContain('applyChatEvent');
  }
});
