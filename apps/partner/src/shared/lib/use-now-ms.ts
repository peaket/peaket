'use client';
// 지금 시각(ms). 정한 간격마다 다시 그려, 열어 둔 화면이 오픈·종료 같은 시각을 지나면 스스로 바뀐다.
import { useEffect, useState } from 'react';

export function useNowMs(intervalMs: number): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const tick = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(tick);
  }, [intervalMs]);
  return nowMs;
}
