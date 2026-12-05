/**
 * 将毫秒格式化为紧凑的终端时长文本
 */
export function formatDuration(value: number): string {
  if (value < 1_000) {
    return `${Math.round(value)} ms`;
  }
  if (value < 10_000) {
    return `${(value / 1_000).toFixed(1)}s`;
  }
  return `${Math.round(value / 1_000)}s`;
}
