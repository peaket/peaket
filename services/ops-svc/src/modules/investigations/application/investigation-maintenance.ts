// F-04-12 하루 기록 검증 스윕(동결 로컬, LCH-260, FX-T12 ㉑).
// 정본: docs/features/forensic-replay.md §6.7.2 '하루 한 번, 열린 사건이 있는 회차의 마지막 판을 다시 계산해 견준다'.
// main.ts가 VerifyDailySnapshots를 꺼내 이 스윕에 넘긴다. 판정은 서비스가 하고, 이 파일은 주기·오류 경계만 맡는다.
import type { VerifyDailySnapshots } from './verify-daily.js';

/** 하루 한 번 [가정]. 정본 §6.7.2는 '하루 한 번'이고 켜는 시각은 정하지 않는다. */
export const SNAPSHOT_VERIFY_SWEEP_MS = 24 * 3_600_000;

export interface SnapshotVerificationSweep {
  tick(): Promise<{ checked: number; mismatched: number }>;
  stop(): void;
}

/**
 * 열린 사건이 있는 회차의 마지막 기록 고정 판을 주기적으로 다시 검증한다.
 * 타이머의 한 바퀴 오류는 `onError`로 넘기고 다음 바퀴를 계속 돈다(한 번의 장애로 검증이 멈추지 않게).
 * `tick()`은 시험이 직접 부를 수 있게 오류를 그대로 던진다.
 */
export function startSnapshotVerificationSweep(d: {
  verify: Pick<VerifyDailySnapshots, 'runOnce'>;
  intervalMs?: number;
  onError?: (e: unknown) => void;
}): SnapshotVerificationSweep {
  let stopped = false;
  let running = false;
  const tick = async (): Promise<{ checked: number; mismatched: number }> => {
    if (stopped || running) return { checked: 0, mismatched: 0 };
    running = true;
    try {
      return await d.verify.runOnce();
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => {
    void tick().catch((e: unknown) => d.onError?.(e));
  }, d.intervalMs ?? SNAPSHOT_VERIFY_SWEEP_MS);
  timer.unref?.();
  return {
    tick,
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
