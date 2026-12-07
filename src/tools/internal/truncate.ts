import { MAX_OUTPUT_BYTES } from './limits.ts';

/**
 * 按 UTF-8 字节上限截断文本，不拆分多字节字符
 */
export function truncateUtf8(value: string, limit: number) {
  if (limit <= 0) {
    return '';
  }
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length <= limit) {
    return value;
  }
  let end = limit;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) {
    end -= 1;
  }
  return bytes.subarray(0, end).toString('utf8');
}

/**
 * 在 UTF-8 字节上限内追加文本
 */
export function appendBounded(
  value: string,
  chunk: string,
  limit: number,
) {
  const remaining = limit - Buffer.byteLength(value, 'utf8');
  if (remaining <= 0) {
    return value;
  }
  const chunkBytes = Buffer.byteLength(chunk, 'utf8');
  return chunkBytes <= remaining
    ? value + chunk
    : value + truncateUtf8(chunk, remaining);
}

/**
 * 按 UTF-8 字节上限截断文本，并在有空间时保留提示后缀
 */
export function truncateWithNotice(
  value: string,
  notice: string | undefined,
  limit: number,
) {
  if (!notice) {
    return truncateUtf8(value, limit);
  }
  const suffix = `\n\n[${notice}]`;
  const suffixBytes = Buffer.byteLength(suffix, 'utf8');
  if (suffixBytes >= limit) {
    return truncateUtf8(suffix.trimStart(), limit);
  }
  return truncateUtf8(value, limit - suffixBytes) + suffix;
}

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
