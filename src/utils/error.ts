/**
 * 从未知错误中提取非空用户可见消息
 */
export function errorMessage(
  error: unknown,
  fallback = 'unknown error',
): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === 'string' && error) {
    return error;
  }
  return fallback;
}
