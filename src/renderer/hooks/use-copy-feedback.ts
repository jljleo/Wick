import { useCallback, useEffect, useRef, useState } from 'react';

export type CopyFeedbackStatus = 'idle' | 'copied' | 'failed';

/** Manage clipboard write feedback with an automatic reset timer cleaned up on unmount. */
export function useCopyFeedback(resetDelayMs = 2000) {
  const [status, setStatus] = useState<CopyFeedbackStatus>('idle');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
    };
  }, [clearTimer]);

  const scheduleReset = useCallback((next: Exclude<CopyFeedbackStatus, 'idle'>) => {
    // 复制是异步的：组件卸载后才 resolve 的写入不得再 setState。
    if (!mountedRef.current) return;
    setStatus(next);
    clearTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setStatus('idle');
    }, resetDelayMs);
  }, [clearTimer, resetDelayMs]);

  const reset = useCallback(() => {
    clearTimer();
    setStatus('idle');
  }, [clearTimer]);

  const copy = useCallback(async (text: string): Promise<boolean> => {
    if (!navigator.clipboard?.writeText) {
      scheduleReset('failed');
      return false;
    }
    try {
      await navigator.clipboard.writeText(text);
      scheduleReset('copied');
      return true;
    } catch {
      scheduleReset('failed');
      return false;
    }
  }, [scheduleReset]);

  return {
    status,
    copied: status === 'copied',
    failed: status === 'failed',
    copy,
    reset,
  };
}
