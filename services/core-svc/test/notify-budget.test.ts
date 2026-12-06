// F-06-9 GAT-252 T1: 알림 원장 기준 월 예산(N-T32 ⑥·⑦, notify §4.10.4, ADR-0389 결정 5, ADR-0418 결정 3).
// 정본: docs/features/notify.md §4.10.4·§11 'N-T32 경보 규칙', docs/review/plans/F-06-9-t1.md §4.
// - 가짜 원장(NotifyUsageLedger)이 KST 달 경계 창을 받고 채널별 SENT 수를 돌려준다. 파드 메모리 누적은 쓰지 않는다.
// - 단가는 notify-cost.ts의 2026-11-26 공개 값이다: SES 1,000통당 0.16달러×환율, 알림톡 13원, SMS 18원, LMS 45원.
// - 0.5·0.8·1.0 경계는 49·50·79·80·99·100%로 바로 아래·위를 넣는다. 가짜 시계만 쓰고 잠을 자지 않는다.
import { PlatformMetrics, fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  NotifyBudgetGuard,
  PromNotifySignals,
  notifyCostKrwOfCounts,
  notifyKstDayRange,
  notifyMonthRangeKst,
  notifyUtcDayRange,
  type NotifyUsageLedger,
  type NotifyUsageSnapshot,
  type NotifyUsageWindow,
} from '../src/modules/notify/index.js';

const NOW = Date.parse('2026-12-06T10:00:00+09:00');
const HOUR = 60 * 60 * 1000;

/** 가짜 원장이 돌려주는 한 스냅샷. 값이 없는 채널은 빼고, 실패는 Error로 표현한다 */
function snapshot(over: Partial<NotifyUsageSnapshot> = {}): NotifyUsageSnapshot {
  return {
    monthByChannel: {},
    emailUtcDay: 0,
    email24h: 0,
    textKstDay: 0,
    sesBounce24h: 0,
    sesComplaint24h: 0,
    ...over,
  };
}

class FakeLedger implements NotifyUsageLedger {
  readonly calls: NotifyUsageWindow[] = [];
  result: NotifyUsageSnapshot | Error = snapshot();

  async read(window: NotifyUsageWindow): Promise<NotifyUsageSnapshot> {
    this.calls.push(window);
    if (this.result instanceof Error) throw this.result;
    return this.result;
  }
}

function harness(o: { ledger?: FakeLedger; budgetKrw?: number; krwPerUsd?: number; now?: number } = {}) {
  const clock = fakeClock({ now: o.now ?? NOW });
  const registry = new PlatformMetrics('core-svc').registry;
  const signals = new PromNotifySignals({ clock: clock.now });
  signals.register(registry);
  const ledger = o.ledger ?? new FakeLedger();
  const logs: Record<string, unknown>[] = [];
  const guard = new NotifyBudgetGuard({
    ledger,
    monthlyBudgetKrw: o.budgetKrw ?? 1300,
    ...(o.krwPerUsd !== undefined ? { krwPerUsd: o.krwPerUsd } : {}),
    clock: clock.now,
    signals,
    log: (line: Record<string, unknown>) => logs.push(line),
  });
  return { clock, registry, signals, ledger, guard, logs };
}

/** 등록된 게이지의 첫 값. 시계열이 없거나 값이 없으면 undefined(0과 구분한다) */
async function gaugeValue(registry: PlatformMetrics['registry'], name: string): Promise<number | undefined> {
  const metric = (await registry.getMetricsAsJSON()).find((m) => m.name === name);
  return metric?.values[0]?.value as number | undefined;
}

describe('F-06-9 N-T32 원장 기준 월 예산', () => {
  test('N-T32 ⑥ 예산 비율은 알림 원장의 KST 이번 달 SENT 배송을 채널 단가로 더해 계산하고 49·50·79·80·99·100%에서 판정이 바뀐다', async () => {
    // ── 경계 함수: KST 달·UTC 하루·KST 하루를 서로 바꾸지 않는다 ──
    expect(notifyMonthRangeKst(Date.parse('2026-01-31T23:59:59.999+09:00'))).toEqual({
      start: new Date('2026-01-01T00:00:00+09:00'),
      end: new Date('2026-02-01T00:00:00+09:00'),
    });
    expect(notifyMonthRangeKst(Date.parse('2026-02-01T00:00:00+09:00'))).toEqual({
      start: new Date('2026-02-01T00:00:00+09:00'),
      end: new Date('2026-03-01T00:00:00+09:00'),
    });
    // 2026-12-01 00:30 KST는 UTC로 2026-11-30 15:30Z다. UTC 하루와 KST 하루가 다르다
    const crossing = Date.parse('2026-12-01T00:30:00+09:00');
    expect(notifyUtcDayRange(crossing)).toEqual({
      start: new Date('2026-11-30T00:00:00.000Z'),
      end: new Date('2026-12-01T00:00:00.000Z'),
    });
    expect(notifyKstDayRange(crossing)).toEqual({
      start: new Date('2026-12-01T00:00:00+09:00'),
      end: new Date('2026-12-02T00:00:00+09:00'),
    });

    // ── 단가: 이메일은 SES 1,000통당 0.16달러×1,400원, 나머지는 원 단가 ──
    expect(notifyCostKrwOfCounts({ EMAIL: 1000 }, 1400)).toBeCloseTo(224, 10);
    expect(notifyCostKrwOfCounts({ EMAIL: 1 }, 1400)).toBeCloseTo(0.224, 10);
    expect(notifyCostKrwOfCounts({ ALIMTALK: 10, SMS: 10, LMS: 10 }, 1400)).toBeCloseTo(760, 10);
    expect(notifyCostKrwOfCounts({}, 1400)).toBe(0);
    // 반올림하지 않는다(게이지는 실수)
    expect(notifyCostKrwOfCounts({ EMAIL: 3 }, 1400)).toBeCloseTo(0.672, 10);

    // ── 경계: 알림톡 13원 × 100건 = 1,300원을 예산으로 두면 100%가 정확히 떨어진다 ──
    const h = harness({ budgetKrw: 1300 });
    expect(h.guard.budgetExhausted(), '첫 읽기 전에는 성공 스냅샷이 없어 fail-closed다').toBe(true);
    expect(h.guard.ratio()).toBeUndefined();
    expect(await gaugeValue(h.registry, 'notify_budget_ratio')).toBeUndefined();

    const cases = [
      { count: 49, ratio: 0.49, exhausted: false },
      { count: 50, ratio: 0.5, exhausted: false },
      { count: 79, ratio: 0.79, exhausted: false },
      { count: 80, ratio: 0.8, exhausted: false },
      { count: 99, ratio: 0.99, exhausted: false },
      { count: 100, ratio: 1, exhausted: true },
    ] as const;
    for (const c of cases) {
      h.ledger.result = snapshot({ monthByChannel: { ALIMTALK: c.count } });
      await h.guard.refresh();
      expect(h.guard.ratio(), `${c.count}%`).toBeCloseTo(c.ratio, 12);
      expect(await gaugeValue(h.registry, 'notify_budget_ratio'), `${c.count}% 게이지`).toBeCloseTo(c.ratio, 12);
      expect(h.guard.budgetExhausted(), `${c.count}% 차단`).toBe(c.exhausted);
    }

    // ── 섞인 채널: SES 환율 1,400·1,000통, 알림톡 13·SMS 18·LMS 45원을 그대로 더한다 ──
    const mixed = harness({ budgetKrw: 10_000 });
    mixed.ledger.result = snapshot({ monthByChannel: { EMAIL: 1000, ALIMTALK: 100, SMS: 100, LMS: 100 } });
    await mixed.guard.refresh();
    // 224 + 1,300 + 1,800 + 4,500 = 7,824원
    expect(mixed.guard.ratio()).toBeCloseTo(0.7824, 12);
    expect(await gaugeValue(mixed.registry, 'notify_budget_ratio')).toBeCloseTo(0.7824, 12);

    // 같은 원장을 다시 읽어도 두 배가 되지 않는다(파드 메모리 누적이 아니다)
    await mixed.guard.refresh();
    expect(mixed.ledger.calls).toHaveLength(2);
    expect(mixed.guard.ratio()).toBeCloseTo(0.7824, 12);
    expect(await gaugeValue(mixed.registry, 'notify_budget_ratio')).toBeCloseTo(0.7824, 12);

    // 원장 읽기 창은 KST 이번 달 [1일 0시, 다음 달 1일 0시)이고 now를 함께 넘긴다
    const window = mixed.ledger.calls[0]!;
    expect(window.monthStart).toEqual(new Date('2026-12-01T00:00:00+09:00'));
    expect(window.monthEnd).toEqual(new Date('2027-01-01T00:00:00+09:00'));
    expect(window.now).toEqual(new Date(NOW));
  });

  test('N-T32 ⑥-b SES 환율은 PEAKET_NOTIFY_KRW_PER_USD를 따르고 예산이 0이면 비율을 만들지 않으며 차단하지 않는다', async () => {
    const h = harness({ budgetKrw: 10_000, krwPerUsd: 2000 });
    h.ledger.result = snapshot({ monthByChannel: { EMAIL: 1000 } });
    await h.guard.refresh();
    // 1,000통 × 0.16달러/1,000통 × 2,000원/달러 = 320원
    expect(h.guard.ratio()).toBeCloseTo(0.032, 12);

    const off = harness({ budgetKrw: 0 });
    off.ledger.result = snapshot({ monthByChannel: { ALIMTALK: 10_000 } });
    await off.guard.refresh();
    expect(off.guard.budgetExhausted(), '예산 0은 기능 끔이라 실패와 무관하게 거짓이다').toBe(false);
    expect(off.guard.ratio(), '예산 0이면 비율 시계열을 만들지 않는다').toBeUndefined();
    expect(await gaugeValue(off.registry, 'notify_budget_ratio')).toBeUndefined();
  });

  test('N-T32 ⑦ 원장 읽기가 실패하면 예산 비율을 0으로 보고하지 않고 문자 대체를 멈춘다', async () => {
    const h = harness({ budgetKrw: 1300 });

    // 첫 읽기부터 실패: 성공 스냅샷이 없으니 fail-closed(참)이고 게이지는 0이 아니라 없음이다
    h.ledger.result = new Error('notification_delivery 읽기 실패');
    await h.guard.refresh();
    expect(h.guard.budgetExhausted()).toBe(true);
    expect(h.logs.some((l) => l.kind === 'notify-budget-ledger-failed'), '원장 실패 판단은 정본 로그로 남긴다').toBe(true);
    expect(h.guard.ratio()).toBeUndefined();
    expect(await gaugeValue(h.registry, 'notify_budget_ratio'), '첫 실패는 0을 쓰지 않는다').toBeUndefined();

    // 성공하면 65%로 판정한다
    h.ledger.result = snapshot({ monthByChannel: { ALIMTALK: 65 } });
    await h.guard.refresh();
    expect(h.guard.ratio()).toBeCloseTo(0.65, 12);
    expect(await gaugeValue(h.registry, 'notify_budget_ratio')).toBeCloseTo(0.65, 12);
    expect(h.guard.budgetExhausted()).toBe(false);

    // 성공 뒤 실패: 마지막 비율을 그대로 두고 0으로 덮지 않는다. 60초가 지나기 전에는 계속 보낸다
    h.ledger.result = new Error('notification_delivery 읽기 실패');
    await h.guard.refresh();
    expect(h.guard.ratio()).toBeCloseTo(0.65, 12);
    expect(await gaugeValue(h.registry, 'notify_budget_ratio'), '실패는 마지막 값을 덮지 않는다').toBeCloseTo(0.65, 12);
    expect(h.guard.budgetExhausted()).toBe(false);
    h.clock.advance(60_000);
    expect(h.guard.budgetExhausted(), '정확히 60초는 아직 오래된 것이 아니다').toBe(false);
    h.clock.advance(1);
    expect(h.guard.budgetExhausted(), '마지막 성공이 60초보다 오래되면 문자 대체를 멈춘다').toBe(true);
    // 오래된 동안에도 게이지는 마지막 성공 비율이다(0이 아니다)
    expect(await gaugeValue(h.registry, 'notify_budget_ratio')).toBeCloseTo(0.65, 12);

    // 회복하면 새 원장 값으로 다시 판정한다
    h.ledger.result = snapshot({ monthByChannel: { ALIMTALK: 10 } });
    await h.guard.refresh();
    expect(h.guard.ratio()).toBeCloseTo(0.1, 12);
    expect(await gaugeValue(h.registry, 'notify_budget_ratio')).toBeCloseTo(0.1, 12);
    expect(h.guard.budgetExhausted()).toBe(false);
  });

  test('N-T32 ⑦-b 원장 창은 UTC 하루·KST 하루 경계를 따로 넘긴다', async () => {
    const now = Date.parse('2026-12-01T00:30:00+09:00');
    const h = harness({ now });
    await h.guard.refresh();
    const window = h.ledger.calls[0]!;
    expect(window.kstDayStart).toEqual(new Date('2026-12-01T00:00:00+09:00'));
    expect(window.utcDayStart).toEqual(new Date('2026-11-30T00:00:00.000Z'));
    expect(window.monthStart).toEqual(new Date('2026-12-01T00:00:00+09:00'));
    expect(window.monthEnd.getTime() - window.monthStart.getTime(), '12월은 31일이다').toBe(31 * 24 * HOUR);
  });

  test('N-T32 ⑦-c 예산으로 문자를 건너뛴 수는 notify_text_skipped_total{reason="budget"}로 센다', async () => {
    const registry = new PlatformMetrics('core-svc').registry;
    const signals = new PromNotifySignals();
    signals.register(registry);
    signals.textSkipped('budget');
    const rows = (await registry.getMetricsAsJSON()).find((m) => m.name === 'notify_text_skipped_total')?.values ?? [];
    expect(rows).toEqual([expect.objectContaining({ labels: { reason: 'budget' }, value: 1 })]);
  });
});
