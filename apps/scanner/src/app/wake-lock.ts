// 화면 꺼짐 방지(W3C Screen Wake Lock, offline-gate §6.2 근무 준비, d5 §3.4 '근무하는 동안 내내').
// 브라우저는 화면이 가려지면 잠금을 스스로 푼다. 다시 보이면 부르는 쪽이 visible()로 알려 다시 건다.
export type WakeLockStatus = 'on' | 'off' | 'unsupported';

export interface WakeLockSentinelLike {
  release(): Promise<void>;
  addEventListener(type: 'release', fn: () => void): void;
}
export interface WakeLockApi {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}
export interface WakeLock {
  start(): void;
  stop(): void;
  visible(): void;
}

export function createWakeLock(o: { api: WakeLockApi | undefined; onStatus(status: WakeLockStatus): void }): WakeLock {
  let wanted = false;
  let requesting = false;
  let held: WakeLockSentinelLike | undefined;

  const acquire = async (): Promise<void> => {
    if (!o.api) {
      o.onStatus('unsupported');
      return;
    }
    if (requesting || held) return;
    requesting = true;
    try {
      const sentinel = await o.api.request('screen');
      if (!wanted) {
        await sentinel.release();
        return;
      }
      held = sentinel;
      sentinel.addEventListener('release', () => {
        if (held !== sentinel) return;
        held = undefined;
        o.onStatus('off');
      });
      o.onStatus('on');
    } catch {
      // 배터리 절약 등으로 거절됐다. 화면이 다시 보일 때 다시 해 본다
      o.onStatus('off');
    } finally {
      requesting = false;
    }
  };

  return {
    start() {
      wanted = true;
      void acquire();
    },
    stop() {
      wanted = false;
      const sentinel = held;
      held = undefined;
      if (o.api) o.onStatus('off');
      void sentinel?.release().catch(() => undefined);
    },
    visible() {
      if (wanted) void acquire();
    },
  };
}
