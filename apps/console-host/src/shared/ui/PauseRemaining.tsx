// 입장 일시정지를 풀어도 되는지 확인할 때까지 남은 시간(d5 §3.3 '일시정지 mm:ss'). 1초마다 이 글자만 다시 그린다.
import { useEffect, useState } from 'react';
import { remainingText } from '@/shared/lib/pause-remaining';

export function PauseRemaining({ until }: { until: string }) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return <time dateTime={until}>{remainingText(until, nowMs)}</time>;
}
