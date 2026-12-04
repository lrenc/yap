import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test';
import {
  mkdir,
  mkdtemp,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { searchContentTool } from '@/tools/files/searchContent.ts';
import { ToolResultStore } from '@/tools/results/store.ts';
import type { ToolResult } from '@/tools/types.ts';

function output(result: string | ToolResult): string {
  return typeof result === 'string' ? result : result.output;
}

describe('searchContentTool', () => {
  let root = '';
  const testWithRipgrep = Bun.which('rg') ? test : test.skip;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yap-search-content-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  testWithRipgrep('searches directories recursively with a glob filter', async () => {
    await mkdir(join(root, 'src'));
    await writeFile(
      join(root, 'src', 'entry.ts'),
      'const needle = 1;\nconst other = 2;\n',
    );
    await writeFile(join(root, 'src', 'entry.js'), 'const needle = 3;\n');
    const tool = searchContentTool(root);

    const result = await tool.execute({
      path: null,
      pattern: 'needle',
      glob: '*.ts',
      ignoreCase: null,
      literal: null,
      context: null,
      limit: null,
    }, new AbortController().signal) as ToolResult;

    expect(result.output).toBe('src/entry.ts:1: const needle = 1;');
    expect(result.details).toEqual({
      matches: 1,
      files: 1,
      limitReached: false,
      byteLimitReached: false,
      linesTruncated: false,
    });
  });

  testWithRipgrep('searches a single file with context and case-insensitive matching', async () => {
    await writeFile(
      join(root, 'notes.txt'),
      'before\nVALUE here\nafter\nvalue again\n',
    );
    const tool = searchContentTool(root);

    const result = await tool.execute({
      path: 'notes.txt',
      pattern: 'value',
      glob: null,
      ignoreCase: true,
      literal: null,
      context: 1,
      limit: null,
    }, new AbortController().signal);

    expect(output(result)).toBe([
      'notes.txt-1- before',
      'notes.txt:2: VALUE here',
      'notes.txt-3- after',
      'notes.txt:4: value again',
    ].join('\n'));
  });

  testWithRipgrep('applies defaults when optional settings are omitted', async () => {
    await writeFile(join(root, 'notes.txt'), 'needle\n');
    const tool = searchContentTool(root);

    const result = await tool.execute({
      path: 'notes.txt',
      pattern: 'needle',
    }, new AbortController().signal);

    expect(output(result)).toBe('notes.txt:1: needle');
  });

  testWithRipgrep('keeps a string null glob as a literal filename pattern', async () => {
    await writeFile(join(root, 'null'), 'needle\n');
    await writeFile(join(root, 'other.txt'), 'needle\n');
    const tool = searchContentTool(root);

    const result = await tool.execute({
      path: null,
      pattern: 'needle',
      glob: 'null',
    }, new AbortController().signal);

    expect(output(result)).toBe('null:1: needle');
  });

  testWithRipgrep('treats the pattern literally when requested', async () => {
    await writeFile(
      join(root, 'matches.txt'),
      'a.b\na-b\na.b\n',
    );
    const tool = searchContentTool(root);

    const result = await tool.execute({
      path: 'matches.txt',
      pattern: 'a.b',
      glob: null,
      ignoreCase: null,
      literal: true,
      context: 0,
      limit: null,
    }, new AbortController().signal);

    expect(output(result)).toBe([
      'matches.txt:1: a.b',
      'matches.txt:3: a.b',
    ].join('\n'));
  });

  testWithRipgrep('allows a whitespace literal', async () => {
    await writeFile(join(root, 'spaces.txt'), 'one two\n');
    const tool = searchContentTool(root);

    const result = await tool.execute({
      path: 'spaces.txt',
      pattern: ' ',
      glob: null,
      ignoreCase: null,
      literal: true,
      context: null,
      limit: null,
    }, new AbortController().signal);

    expect(output(result)).toBe('spaces.txt:1: one two');
  });

  testWithRipgrep('does not search repository metadata', async () => {
    await mkdir(join(root, '.git'));
    await writeFile(join(root, '.git', 'secret.txt'), 'needle\n');
    await writeFile(join(root, 'visible.txt'), 'needle\n');
    const tool = searchContentTool(root);

    const result = await tool.execute({
      path: null,
      pattern: 'needle',
      glob: null,
      ignoreCase: null,
      literal: null,
      context: null,
      limit: null,
    }, new AbortController().signal);

    expect(output(result)).toBe('visible.txt:1: needle');
  });

  testWithRipgrep('searches a saved result through its ordinary file path', async () => {
    const results = new ToolResultStore(join(root, '.results'));
    const artifact = await results.save({
      tool: 'read_directory',
      content: 'first\nneedle\nthird\n',
    });
    const tool = searchContentTool(root);

    const result = await tool.execute({
      path: artifact.path,
      pattern: 'needle',
      glob: null,
      ignoreCase: null,
      literal: null,
      context: null,
      limit: null,
    }, new AbortController().signal);

    expect(output(result)).toBe(
      `${artifact.path}:2: needle`,
    );
    await results.cleanup();
  });

  testWithRipgrep('stops at the match limit and reports it', async () => {
    await writeFile(
      join(root, 'many.txt'),
      Array.from({ length: 300 }, (_, index) => (
        `needle ${index + 1}`
      )).join('\n'),
    );
    const tool = searchContentTool(root);

    const result = await tool.execute({
      path: 'many.txt',
      pattern: 'needle',
      glob: null,
      ignoreCase: null,
      literal: null,
      context: null,
      limit: 2,
    }, new AbortController().signal) as ToolResult;

    expect(result.output).toContain('many.txt:1: needle 1');
    expect(result.output).toContain('many.txt:2: needle 2');
    expect(result.output).not.toContain('needle 3');
    expect(result.output).toContain(
      '[2 matches limit reached. Increase limit, '
      + 'or narrow path, pattern, or glob]',
    );
    expect(result.details).toMatchObject({
      matches: 2,
      limitReached: true,
    });
  });

  testWithRipgrep('stops before the output grows past the byte limit', async () => {
    const text = `needle ${'x'.repeat(400)}`;
    await writeFile(
      join(root, 'wide.txt'),
      Array.from({ length: 100 }, () => text).join('\n'),
    );
    const tool = searchContentTool(root);

    const result = await tool.execute({
      path: 'wide.txt',
      pattern: 'needle',
      glob: null,
      ignoreCase: null,
      literal: null,
      context: null,
      limit: null,
    }, new AbortController().signal) as ToolResult;

    expect(result.details).toMatchObject({
      byteLimitReached: true,
    });
    expect(result.output).toContain(
      '[16 KiB limit reached. Narrow path, pattern, or glob, '
      + 'or reduce context]',
    );
    expect(Buffer.byteLength(result.output, 'utf8')).toBeLessThan(
      16 * 1024 + 100,
    );
  });

  testWithRipgrep('points to full-line inspection when truncated', async () => {
    await writeFile(
      join(root, 'long.txt'),
      `needle ${'x'.repeat(600)}\n`,
    );
    const tool = searchContentTool(root);

    const result = await tool.execute({
      path: 'long.txt',
      pattern: 'needle',
      glob: null,
      ignoreCase: null,
      literal: null,
      context: null,
      limit: null,
    }, new AbortController().signal) as ToolResult;

    expect(result.details).toMatchObject({
      linesTruncated: true,
    });
    expect(result.output).toContain(
      'Some lines truncated to 500 characters. '
      + 'Inspect the reported line number to view the full line',
    );
  });

  testWithRipgrep('reports no matches without treating it as an error', async () => {
    await writeFile(join(root, 'empty.txt'), 'content\n');
    const tool = searchContentTool(root);

    expect(output(await tool.execute({
      path: 'empty.txt',
      pattern: 'missing',
      glob: null,
      ignoreCase: null,
      literal: null,
      context: null,
      limit: null,
    }, new AbortController().signal))).toBe('No matches found');
  });

  test('rejects glob filters for a single file', async () => {
    await writeFile(join(root, 'file.txt'), 'content\n');
    const tool = searchContentTool(root);

    await expect(tool.execute({
      path: 'file.txt',
      pattern: 'content',
      glob: '*.txt',
      ignoreCase: null,
      literal: null,
      context: null,
      limit: null,
    }, new AbortController().signal)).rejects.toThrow(
      'glob is only supported when searching a directory',
    );
  });

  test('fails promptly when ripgrep is unavailable', async () => {
    await writeFile(join(root, 'file.txt'), 'content\n');
    const tool = searchContentTool(root);
    const path = process.env.PATH;
    process.env.PATH = '';
    try {
      await expect(tool.execute({
        path: 'file.txt',
        pattern: 'content',
        glob: null,
        ignoreCase: null,
        literal: null,
        context: null,
        limit: null,
      }, new AbortController().signal)).rejects.toThrow(
        'Cannot run ripgrep',
      );
    } finally {
      if (path === undefined) {
        delete process.env.PATH;
      } else {
        process.env.PATH = path;
      }
    }
  });

  test('describes its defaults and display summary', async () => {
    const tool = searchContentTool(root);

    expect(tool.description).toContain('matching path or line is unknown');
    expect(tool.description).toContain('Directories are searched recursively');
    expect(tool.description).toContain('Does not search file names');
    expect(tool.requirements).toEqual([{
      command: 'rg',
      name: 'ripgrep',
    }]);
    expect(tool.parameters).toMatchObject({
      properties: {
        pattern: {
          description: expect.stringContaining('Regular expression'),
        },
        limit: {
          description: expect.stringContaining('Pass null for 100'),
        },
      },
    });
    expect(tool.display?.target?.({
      path: null,
      pattern: 'HISTORY_INSTRUCTIONS',
    })).toBe('HISTORY_INSTRUCTIONS in .');
    expect(tool.display?.target?.({
      path: 'src',
      pattern: 'needle',
    })).toBe('needle in src');
    expect(tool.display?.facts?.({
      args: {},
      details: {
        matches: 2,
        files: 1,
        limitReached: true,
      },
      output: '',
    })).toEqual(['2 matches', '1 file', 'limit reached']);
  });
});
