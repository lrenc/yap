import { MAX_OUTPUT_BYTES } from './limits.ts';

/**
 * 按行数、起始行和字节上限截取文本
 */
export function truncateLines(
  lines: readonly string[],
  { start = 0, limit }: { start?: number; limit: number },
) {
  let end = start;
  let bytes = 0;
  let byteLimitReached = false;
  for (const line of lines.slice(start, start + limit)) {
    const size = Buffer.byteLength(line, 'utf8');
    if (bytes + size > MAX_OUTPUT_BYTES) {
      byteLimitReached = true;
      break;
    }
    bytes += size;
    end += 1;
  }
  return {
    content: lines.slice(start, end).join(''),
    lineCount: end - start,
    byteLimitReached,
  };
}
