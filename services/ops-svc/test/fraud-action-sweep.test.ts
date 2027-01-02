// 부정 예매 조치 정비의 한 바퀴(F-04-13 IR-30): 겹쳐 돌지 않고, 한 바퀴는 한 시각으로 본다.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { startFraudActionSweep } from '../src/modules/investigations/application/fraud-action-sweep.js';

beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => void vi.useRealTimers());

test('FX-T12 ㊾-3 앞 바퀴가 끝나기 전에는 새 바퀴를 시작하지 않고, 실패한 바퀴 뒤에도 다음 바퀴가 돈다', async () => {
  const seen: [string, number][] = [];
  let finishFirst = (): void => undefined;
  const first = new Promise<void>((resolve) => (finishFirst = resolve));
  let rounds = 0;
  const step = (name: string) => async (nowMs: number) => {
    seen.push([name, nowMs]);
    return 0;
  };
  const sweep = startFraudActionSweep({
    intervalMs: 60_000,
    actions: {
      expireDue: async (nowMs) => {
        seen.push(['expire', nowMs]);
        rounds += 1;
        if (rounds === 1) await first;
        if (rounds === 2) throw new Error('끊김');
        return 0;
      },
      notifyDeadlines: step('notify'),
      closeDueCases: step('close'),
    },
  });
  await vi.advanceTimersByTimeAsync(150_000);
  expect(seen).toEqual([['expire', 1_060_000]]);
  finishFirst();
  await vi.advanceTimersByTimeAsync(0);
  expect(seen.slice(1)).toEqual([['notify', 1_060_000], ['close', 1_060_000]]);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(seen.slice(3)).toEqual([['expire', 1_180_000], ['expire', 1_240_000], ['notify', 1_240_000], ['close', 1_240_000]]);
  sweep.stop();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(seen).toHaveLength(7);
});
