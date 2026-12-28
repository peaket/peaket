// 자동 제어 일시정지가 저절로 풀리기까지 남은 시간(d5 §3.3 '일시정지 mm:ss'). 1초마다 이 글자만 다시 그린다.
import { useEffect, useState } from 'react';

/** '7:05'. 이미 지났으면 '0:00' */
export function remainingText(until: string, nowMs: number): string {
  const seconds = Math.max(0, Math.ceil((Date.parse(until) - nowMs) / 1_000));
  return Number.isFinite(seconds) ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '';
}

export function PauseRemaining({ until }: { until: string }) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return <time dateTime={until}>{remainingText(until, nowMs)}</time>;
}
