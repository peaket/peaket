'use client';
import { useEffect, useState } from 'react';

/** 지금 시각(ms). 서버가 준 다시 시도 하한(retryAt)이 지나면 다시 그려 [다시 올리기]가 열리게 한다 */
export function useRetryClock(rows: Iterable<{ status: string; retryAt?: number }>): number {
  const [now, setNow] = useState(() => Date.now());
  const next = Math.min(...[...rows].flatMap((r) => (r.retryAt !== undefined && r.retryAt > now ? [r.retryAt] : [])));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [next, now]);
  return now;
}
