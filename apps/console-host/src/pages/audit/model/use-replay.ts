// SCR-031 인시던트 리플레이의 재생 시계(d5 §7.4). 화면 안에서만 흐르고 요청을 보내지 않는다.
import { useEffect, useState } from 'react';
import type { ReplayEvent } from './audit';

const REPLAY_TICK_MS = 250;
const MINUTE = 60;
const HOUR = 60 * MINUTE;

/** 재생 속도: 1초 동안 흐르는 초 */
export const REPLAY_SPEEDS: readonly { speed: number; label: string }[] = [
  { speed: 1, label: '실제 속도' },
  { speed: 10, label: '1초에 10초' },
  { speed: MINUTE, label: '1초에 1분' },
  { speed: 10 * MINUTE, label: '1초에 10분' },
  { speed: HOUR, label: '1초에 1시간' },
  { speed: 6 * HOUR, label: '1초에 6시간' },
];
/** 고르지 않았을 때 처음부터 끝까지 걸리는 시간의 한도 */
const COMFORTABLE_MS = 60_000;

/** 구간을 1분 안에 다 보는 가장 느린 속도 */
export function defaultSpeedOf(spanMs: number): number {
  return (REPLAY_SPEEDS.find(({ speed }) => spanMs / speed <= COMFORTABLE_MS) ?? REPLAY_SPEEDS.at(-1)!).speed;
}

/** 처음 위치는 지금이다(플레이어가 마지막 사건으로 잘라 보인다) */
export function useReplay(timeline: readonly ReplayEvent[]) {
  const [isPlaying, setPlaying] = useState(false);
  const [positionMs, setPositionMs] = useState(() => Date.now());
  const [chosenSpeed, setChosenSpeed] = useState<number | null>(null);
  const startMs = timeline[0]?.atMs ?? 0;
  const endMs = timeline.at(-1)?.atMs ?? 0;
  const speed = chosenSpeed ?? defaultSpeedOf(endMs - startMs);

  useEffect(() => {
    if (!isPlaying || endMs === 0) return undefined;
    const timer = setInterval(() => {
      setPositionMs((prev) => {
        const next = Math.max(prev, startMs) + REPLAY_TICK_MS * speed;
        if (next < endMs) return next;
        setPlaying(false);
        return endMs;
      });
    }, REPLAY_TICK_MS);
    return () => clearInterval(timer);
  }, [isPlaying, speed, startMs, endMs]);

  return {
    positionMs,
    isPlaying,
    speed,
    setSpeed: setChosenSpeed,
    /** 끝에서 누르면 처음부터 다시 재생한다 */
    toggle: () => {
      if (!isPlaying && positionMs >= endMs) setPositionMs(startMs);
      setPlaying(!isPlaying);
    },
    /** 위치를 옮기면 멈춘다 */
    seek: (ms: number) => {
      setPlaying(false);
      setPositionMs(ms);
    },
  };
}
