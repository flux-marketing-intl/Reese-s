import { useCallback, useEffect, useRef } from 'react';
import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * Queues React Query invalidations and flushes deduplicated active queries
 * at most once per `windowMs` (leading + single trailing flush).
 * Pauses while `document.hidden` is true and flushes once when visible again.
 */
export function useThrottledInvalidate(queryClient: QueryClient, windowMs = 2500) {
  const pendingRef = useRef<Map<string, QueryKey>>(new Map());
  const timerRef = useRef<number | null>(null);
  const lastFlushAtRef = useRef<number>(0);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const flushNow = useCallback(() => {
    clearTimer();
    if (typeof document !== 'undefined' && document.hidden) return;
    if (pendingRef.current.size === 0) return;

    const keys = Array.from(pendingRef.current.values());
    pendingRef.current.clear();
    lastFlushAtRef.current = Date.now();

    for (const queryKey of keys) {
      void queryClient.invalidateQueries({ queryKey, refetchType: 'active' });
    }
  }, [clearTimer, queryClient]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        clearTimer();
      } else if (pendingRef.current.size > 0) {
        flushNow();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearTimer();
      pendingRef.current.clear();
    };
  }, [clearTimer, flushNow]);

  return useCallback(
    (keys: QueryKey[]) => {
      for (const key of keys) {
        pendingRef.current.set(JSON.stringify(key), key);
      }

      if (typeof document !== 'undefined' && document.hidden) {
        clearTimer();
        return;
      }

      const elapsed = Date.now() - lastFlushAtRef.current;
      if (elapsed >= windowMs && timerRef.current === null) {
        flushNow();
        return;
      }

      if (timerRef.current === null) {
        const remaining = Math.max(0, windowMs - elapsed);
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          flushNow();
        }, remaining);
      }
    },
    [clearTimer, flushNow, windowMs],
  );
}
