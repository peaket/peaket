// 남은 시간 글이 화면을 열어 둔 동안에도 맞게, 지금 시각을 주기로 다시 읽는다(서버를 다시 부르지는 않는다).
import { useEffect, useState } from 'react';

const TICK_MS = 30_000;

export function useNow(): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return nowMs;
}
