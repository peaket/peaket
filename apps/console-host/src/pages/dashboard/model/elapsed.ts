// 지난 시간·남은 시간 글과, 그 글을 다시 세게 하는 시계.
import { useEffect, useState } from 'react';

/** 지난 시간 글. 읽지 못하면 null(그리지 않는다) */
export function agoText(iso: string | null | undefined, nowMs: number): string | null {
  const ms = iso ? nowMs - Date.parse(iso) : Number.NaN;
  if (!Number.isFinite(ms)) return null;
  const seconds = Math.max(0, Math.floor(ms / 1_000));
  if (seconds < 60) return `${seconds}초 전`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간 ${minutes % 60}분 전`;
  return `${Math.floor(hours / 24)}일 전`;
}

/** 지금 시각. 처음 그릴 때는 0이라, 0이면 시간에 기대는 글을 그리지 않는다 */
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
