// F-04-13 1분 [가정] 조치 정비. expireDue → notifyDeadlines → closeDueCases를 한 바퀴에 부른다.
export interface FraudSweepActions {
  expireDue(nowMs: number): Promise<number>;
  notifyDeadlines(nowMs: number): Promise<number>;
  closeDueCases(nowMs: number): Promise<number>;
}

export interface FraudSweep {
  tick(): Promise<void>;
  stop(): void;
}

export function startFraudActionSweep(o: { actions: FraudSweepActions; intervalMs: number; now?: () => number }): FraudSweep {
  /** 한 바퀴는 한 시각으로 본다. 중간에 기한이 지나 만료와 알림이 엇갈리지 않게 한다 */
  const tick = async (): Promise<void> => {
    const now = (o.now ?? Date.now)();
    await o.actions.expireDue(now);
    await o.actions.notifyDeadlines(now);
    await o.actions.closeDueCases(now);
  };
  let isRunning = false;
  const timer = setInterval(() => {
    // 앞 바퀴가 1분을 넘겼으면 이번은 건너뛴다. 같은 사건을 두 바퀴가 함께 고치지 않는다
    if (isRunning) return;
    isRunning = true;
    void tick()
      .catch(() => undefined)
      .finally(() => {
        isRunning = false;
      });
  }, o.intervalMs);
  timer.unref?.();
  return {
    tick,
    stop() {
      clearInterval(timer);
    },
  };
}
