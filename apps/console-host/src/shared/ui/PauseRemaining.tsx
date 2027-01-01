// 입장 일시정지를 풀어도 되는지 확인할 때까지 남은 시간(d5 §3.3 '일시정지 mm:ss'). 1초마다 이 글자만 다시 그린다.
// 그때가 지났는데도 일시정지면 정상이 아니라 멈춘 채 둔 것이다(ADR-0721).
import { useEffect, useState } from 'react';

/** '7:05'. 이미 지났으면 '풀지 않음' */
export function remainingText(until: string, nowMs: number): string {
  const seconds = Math.ceil((Date.parse(until) - nowMs) / 1_000);
  if (seconds <= 0) return '풀지 않음';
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
