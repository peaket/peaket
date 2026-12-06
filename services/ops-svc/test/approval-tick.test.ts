// F-06-3 S1a 재현·회귀 시험: 승인 수명주기 5분 작업(시험 담당, 2026-12-06).
// 정본: docs/review/plans/F-06-3-s1a.md §2.2·§3.2·§3.3, docs/features/settlement.md §5.1,
// docs/architecture.md §8.6 7. 300,000ms 간격·정지·tick 결과의 expired/failed 합산, failed>0 작업 경고를 본다.
import { fakeClock } from '@peaket/platform';
import type { PlatformLogger } from '@peaket/platform';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ApprovalLifecycle } from '../src/modules/approvals/index.js';
import { MemoryApprovalLifecycleStore } from '../src/modules/approvals/adapters/memory-lifecycle-store.js';
import { ApprovalTickJob, APPROVAL_TICK_INTERVAL_MS } from '../src/jobs/approval-tick.js';

const NOW = Date.parse('2026-11-30T06:00:00.000Z');

const tickResult = (over: Partial<{ escalated: number; expired: number; failed: number }> = {}) => ({
  escalated: 0,
  expired: 0,
  failed: 0,
  ...over,
});

const fakeLifecycle = (result: { escalated: number; expired: number; failed: number }) => {
  const tick = vi.fn(async () => result);
  return { tick, lifecycle: { tick } as unknown as ApprovalLifecycle };
};

const spyLogger = () => {
  const calls: unknown[][] = [];
  const warn = (...args: unknown[]): void => {
    calls.push(args);
  };
  return { calls, logger: { warn } as unknown as PlatformLogger };
};

let job: ApprovalTickJob | undefined;

afterEach(() => {
  job?.stop();
  job = undefined;
  vi.useRealTimers();
});

describe('F-06-3 S1a IR-02 승인 수명주기 5분 작업', () => {
  test('F-06-3 S1a IR-02 300,000ms마다 ApprovalLifecycle.tick을 부른다(299,999ms에는 0회, stop 뒤 0회)', async () => {
    vi.useFakeTimers();
    const { tick, lifecycle } = fakeLifecycle(tickResult());
    job = new ApprovalTickJob(lifecycle, spyLogger().logger);

    expect(APPROVAL_TICK_INTERVAL_MS).toBe(300_000);

    job.start();
    await vi.advanceTimersByTimeAsync(299_999);
    expect(tick).toHaveBeenCalledTimes(0);

    await vi.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(1);

    job.stop();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(tick).toHaveBeenCalledTimes(1);
  });

  test('F-06-3 S1a IR-02 tick이 failed를 내면 작업 로그에 failed 수를 남긴다 [ASVS v5.0.0-16.2.1]', async () => {
    vi.useFakeTimers();
    const { tick, lifecycle } = fakeLifecycle(tickResult({ failed: 1 }));
    const { calls, logger } = spyLogger();
    job = new ApprovalTickJob(lifecycle, logger);

    job.start();
    await vi.advanceTimersByTimeAsync(300_000);

    expect(tick).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toMatchObject({ failed: 1 });
  });

  test('F-06-3 S1a IR-12 ApprovalLifecycle.tick이 payoutExpiry.expireDue를 부르고 expired·failed를 더한다', async () => {
    const expireDue = vi.fn(async () => ({ expired: 2, failed: 1 }));
    const lifecycle = new ApprovalLifecycle({
      store: new MemoryApprovalLifecycleStore(),
      reauth: { verify: async () => ({ accountId: 'system', factors: [] }) },
      clock: fakeClock({ now: NOW }),
      payoutExpiry: { expireDue },
    });

    const out = await lifecycle.tick();

    expect(out).toEqual({ escalated: 0, expired: 2, failed: 1 });
    expect(expireDue).toHaveBeenCalledTimes(1);
    expect(expireDue).toHaveBeenCalledWith(NOW, {});
  });
});
