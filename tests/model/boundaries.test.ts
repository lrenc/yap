import { describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(
  fileURLToPath(new URL('../..', import.meta.url)),
  'src/model',
);

async function read(path: string): Promise<string> {
  return fs.readFile(join(root, path), 'utf8');
}

describe('model boundaries', () => {
  test('generic Responses and transport code has no provider dispatch', async () => {
    const files = [
      'api/responses/adapter.ts',
      'api/responses/client.ts',
      'transport/http.ts',
      'transport/sse.ts',
      'transport/stream.ts',
    ];

    for (const path of files) {
      const source = await read(path);
      expect(source).not.toContain('deepseek');
      expect(source).not.toContain('zhipu');
      expect(source).not.toContain('AdapterName');
      expect(source).not.toContain('getAdapter');
    }
  });

  test('provider adapters do not branch on concrete model IDs', async () => {
    const files = [
      'providers/deepseek.ts',
      'providers/zhipu.ts',
    ];

    for (const path of files) {
      const source = await read(path);
      expect(source).not.toContain('deepseek-flash');
      expect(source).not.toContain('deepseek-v4-pro');
      expect(source).not.toContain('glm-5.4');
      expect(source).not.toContain('model.id ===');
    }
  });

  test('model identity does not expose adapter implementation', async () => {
    const source = await read('types.ts');
    const identity = source.match(
      /export interface ModelIdentity \{[\s\S]*?\n\}/,
    )?.[0];

    expect(identity).toBeDefined();
    expect(identity).not.toContain('adapter');
  });
});
