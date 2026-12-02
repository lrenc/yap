/**
 * 为异步事件流补充取消时的清理逻辑
 */
export function cancellable<T>(
  events: AsyncGenerator<T>,
  cancel: () => Promise<unknown>,
): AsyncGenerator<T> {
  const finish = events.return.bind(events);
  const fail = events.throw.bind(events);

  events.return = async value => {
    const cleanup = cancel();
    try {
      return await finish(value);
    } finally {
      await cleanup;
    }
  };

  events.throw = async error => {
    const cleanup = cancel();
    try {
      return await fail(error);
    } finally {
      await cleanup;
    }
  };
  return events;
}
