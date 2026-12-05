/**
 * 统计文本中的换行符数量，CRLF 算作一个换行
 */
export function lineBreakCount(text: string): number {
  return [...text.matchAll(createLineBreakMatcher())].length;
}

const TRAILING_LINE_BREAK = /(?:\r\n|\r|\n)$/u;

/**
 * 判断文本是否以换行符结束
 */
export function endsWithLineBreak(text: string): boolean {
  return TRAILING_LINE_BREAK.test(text);
}

/**
 * 统计文本行数；空文本为 0 行，末尾换行不产生额外空行
 */
export function lineCount(text: string): number {
  if (text === '') {
    return 0;
  }
  const breaks = lineBreakCount(text);
  return endsWithLineBreak(text) ? breaks : breaks + 1;
}

/**
 * 拆分文本并保留每行末尾的原始换行符
 */
export function splitTextLines(text: string): string[] {
  return text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/gu) ?? [];
}

/**
 * 移除一行末尾的一个换行符
 */
export function stripLineEnding(line: string): string {
  return line.replace(TRAILING_LINE_BREAK, '');
}

/**
 * 创建独立的全局换行匹配器，避免共享 lastIndex 状态
 */
export function createLineBreakMatcher(): RegExp {
  return /\r\n|\r|\n/g;
}
