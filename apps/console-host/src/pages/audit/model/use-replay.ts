// SCR-031 인시던트 리플레이의 재생 시계(d5 §7.4). 화면 안에서만 흐르고 요청을 보내지 않는다.
import { useEffect, useState } from 'react';
import type { ReplayEvent } from './audit';

const REPLAY_TICK_MS = 250;

/** 처음 위치는 지금이다(플레이어가 마지막 사건으로 잘라 보인다) */
export function useReplay(timeline: readonly ReplayEvent[]) {
  const [isPlaying, setPlaying] = useState(false);
  const [positionMs, setPositionMs] = useState(() => Date.now());
  const [speed, setSpeed] = useState(1);

  useEffect(() => {
    if (!isPlaying || timeline.length === 0) return;
    const timer = setInterval(() => {
      setPositionMs((prev) => {
        const next = prev + REPLAY_TICK_MS * speed;
        const end = timeline[timeline.length - 1].atMs;
        if (next >= end) {
          setPlaying(false);
          return end;
        }
        return next;
      });
    }, REPLAY_TICK_MS);
    return () => clearInterval(timer);
  }, [isPlaying, speed, timeline]);

  return {
    positionMs,
    isPlaying,
    speed,
    setSpeed,
    toggle: () => setPlaying((p) => !p),
    /** 위치를 옮기면 멈춘다 */
    seek: (ms: number) => {
      setPlaying(false);
      setPositionMs(ms);
    },
  };
}
