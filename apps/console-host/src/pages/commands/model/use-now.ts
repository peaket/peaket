// 1초마다 다시 그리는 화면 시계(요청을 보내지 않는다). 남은 시간을 그릴 것이 있을 때만 돈다.
import { useEffect, useState } from 'react';

const CLOCK_MS = 1_000;

export function useNow(isRunning: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!isRunning) return undefined;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, [isRunning]);
  return nowMs;
}
