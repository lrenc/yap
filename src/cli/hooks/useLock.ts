import { useRef, useState } from 'react';

/**
 * 串行执行异步操作并阻止重复触发
 */
export default function useLock() {
  const [locked, setLocked] = useState(false);
  const ref = useRef(false);

  const run = async (
    action: () => Promise<void>,
    onError: (error: unknown) => void,
  ): Promise<boolean> => {
    if (ref.current) {
      return false;
    }
    ref.current = true;
    setLocked(true);
    try {
      await action();
      return true;
    } catch (error) {
      onError(error);
      return false;
    } finally {
      ref.current = false;
      setLocked(false);
    }
  };

  return {
    locked,
    run,
  };
}
