// R-T53 ④~⑧ 일괄 환불 실행기의 온세일 윈도우 미루기(GAT-120 잔여, ADR-0404, ADR-0069 결정 10, POL-028, docs/devops.md §8.2 '배경 작업 미루기').
// 대형·중형 온세일 윈도우(T−10분~T+60분)에는 새 묶음을 시작하지 않고 요청에 미룸(시작·끝)을 남기며, 이미 시작한 묶음은 끝낸다.
// 일정을 읽지 못하면 마지막으로 읽은 일정을 쓰고 SEV3를 낸다. 미루는 시간은 최대 70분이다.
// 가짜는 경계 둘뿐이다: 결제사 취소기(기록만)와 core-svc 온세일 일정 원천(OnsaleOpensSource, 실제 어댑터는 http-core-onsale-opens.test.ts).
// 실행기·달력 캐시·미룸 판정은 진짜 코드이고, 저장소는 짝 가짜 MemoryEventRefundStore다.
// 기준 트리: onsaleCalendar 의존·CachedOnsaleCalendar가 없어 실패한다.
import { describe, expect, test } from 'vitest';
import { MemoryEventRefundAttemptStore, MemoryEventRefundStore } from '../src/modules/refund/adapters/memory-event-refund-store.js';
import { CachedOnsaleCalendar } from '../src/modules/refund/application/onsale-calendar.js';
import { EventRefundService } from '../src/modules/refund/application/event-refund-service.js';
import type { EventRefundAlert, EventRefundCanceller, OnsaleOpensSource } from '../src/modules/refund/domain/event-refund-ports.js';
import type { EventRefundTarget, RefundPgProvider } from '../src/modules/refund/domain/event-refund.js';
import type { OnsaleOpen } from '../src/modules/refund/domain/onsale-deferral.js';

const MIN = 60_000;
const DAY = 86_400_000;
const T = Date.parse('2026-12-05T11:00:00.000Z');
const id = (n: number) => `0194f120-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const EVENT = id(0xe1);
const EVENT2 = id(0xe2);
const EVENT3 = id(0xe3);
const OTHER = id(0xa1);
const REQUEST = id(0x1);
const REQUEST2 = id(0x2);
const REQUEST3 = id(0x3);

const target = (n: number, pg: RefundPgProvider = 'TOSS'): EventRefundTarget => ({
  orderId: id(0x100000 + n),
  ticketId: id(0x200000 + n),
  seatId: `seat-${n}`,
  payerAccountId: id(7),
  ticketPrice: 52_000,
  bookedAtMs: T - DAY,
  saleEndsAtMs: T + 7 * DAY,
  pg,
});

/** core-svc 온세일 일정 원천의 짝 가짜(포트 OnsaleOpensSource). 읽은 범위를 남기고, fail이면 던진다 */
class FakeOnsaleOpens implements OnsaleOpensSource {
  opens: OnsaleOpen[] = [];
  fail = false;
  readonly reads: { fromMs: number; untilMs: number }[] = [];
  async opensBetween(fromMs: number, untilMs: number): Promise<readonly OnsaleOpen[]> {
    this.reads.push({ fromMs, untilMs });
    if (this.fail) throw new Error('onsale-schedule-timeout');
    return this.opens.filter((o) => o.opensAtMs >= fromMs && o.opensAtMs < untilMs);
  }
}

class RecordingAlert implements EventRefundAlert {
  readonly raised: Parameters<EventRefundAlert['raise']>[0][] = [];
  async raise(q: Parameters<EventRefundAlert['raise']>[0]): Promise<void> {
    this.raised.push(q);
  }
}

function world(o: { isBatchPaused?: () => boolean; targets: EventRefundTarget[]; nowMs: number; firstBatch?: number; onCall?: () => void }) {
  let now = o.nowMs;
  const store = new MemoryEventRefundStore();
  const attempts = new MemoryEventRefundAttemptStore();
  const source = new FakeOnsaleOpens();
  const alert = new RecordingAlert();
  const calls: { ticketId: string; atMs: number }[] = [];
  const canceller: EventRefundCanceller = {
    cancel: async (t) => {
      calls.push({ ticketId: t.ticketId, atMs: now });
      o.onCall?.();
      return { status: 'REFUNDED' };
    },
  };
  const service = new EventRefundService({
    store,
    targets: { list: async () => o.targets },
    canceller,
    attempts,
    alert,
    onsaleCalendar: new CachedOnsaleCalendar({ source }),
    ...(o.isBatchPaused ? { isBatchPaused: o.isBatchPaused } : {}),
    nowMs: () => now,
    deadlineMs: () => now + 5_000,
    concurrency: 1,
    firstBatch: o.firstBatch ?? 100,
    batchSize: 100,
  });
  const start = (requestId = REQUEST, eventId = EVENT) => service.start({ eventId, requestId, fault: 'FORCE_MAJEURE', ruledBy: 'commander-1', confirmedBy: 'operator-2' });
  return {
    store,
    attempts,
    source,
    alert,
    calls,
    service,
    start,
    at: (ms: number) => {
      now = ms;
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('R-T53 ④ 창 안의 새 묶음은 미루고 창 끝에 보낸다', () => {
  test('R-T53 ④ 다른 회차의 대형 오픈 T의 창 안(T−5분)에 확정하면 결제사 호출·시도 기록 0이고 미룸(T−5분 ~ T+60분)이 남으며, 끝 −1ms까지는 일정을 다시 읽지 않고, 끝에 모두 보내고 미룸을 지운다', async () => {
    const w = world({ targets: [target(1), target(2), target(3, 'PORTONE')], nowMs: T - 5 * MIN });
    w.source.opens = [{ eventId: OTHER, opensAtMs: T, scale: 'LARGE' }];
    const started = await w.start();
    expect(w.calls).toEqual([]);
    expect(w.attempts.attempts).toEqual([]);
    expect(started.status).toBe('RUNNING');
    expect(started.onsaleDeferral).toEqual({ sinceMs: T - 5 * MIN, untilMs: T + 60 * MIN });
    expect((await w.store.items(REQUEST)).map((i) => i.status)).toEqual(['PENDING', 'PENDING', 'PENDING']);
    const readsAfterStart = w.source.reads.length;
    expect(readsAfterStart).toBe(1);

    w.at(T + 60 * MIN - 1);
    await w.service.runDue();
    expect(w.calls).toEqual([]);
    expect(w.source.reads).toHaveLength(readsAfterStart);

    w.at(T + 60 * MIN);
    await w.service.runDue();
    expect(w.calls.map((c) => c.atMs)).toEqual([T + 60 * MIN, T + 60 * MIN, T + 60 * MIN]);
    const done = await w.service.get(REQUEST);
    expect(done.status).toBe('COMPLETED');
    expect(done.onsaleDeferral).toBeUndefined();
    expect(w.attempts.attempts.map((a) => a.outcome)).toEqual(['SUCCESS', 'SUCCESS', 'SUCCESS']);
  });

  test('R-T53 ④ 소형·규모 없는 회차의 오픈 중에는 미루지 않고 바로 보낸다', async () => {
    const w = world({ targets: [target(1), target(2)], nowMs: T });
    w.source.opens = [
      { eventId: OTHER, opensAtMs: T, scale: 'SMALL' },
      { eventId: id(0xa2), opensAtMs: T, scale: null },
    ];
    const started = await w.start();
    expect(w.calls).toHaveLength(2);
    expect(started.status).toBe('COMPLETED');
    expect(started.onsaleDeferral).toBeUndefined();
  });
});

describe('관제가 일괄 환불의 새 묶음을 멈춤(명령 9, ADR-0676)', () => {
  test('C-T51 ADR-0676 멈춘 동안 새 묶음을 보내지 않고 요청은 남으며, 다시 켜면 이어 보낸다', async () => {
    let paused = true;
    const w = world({ targets: [target(1), target(2)], nowMs: T, isBatchPaused: () => paused });
    expect((await w.start()).status).toBe('RUNNING');
    await w.service.runDue();
    expect(w.calls).toEqual([]);
    paused = false;
    await w.service.runDue();
    expect(w.calls).toHaveLength(2);
    expect((await w.service.get(REQUEST)).status).toBe('COMPLETED');
  });
});

describe('R-T53 ⑤ 이미 시작한 묶음은 끝낸다', () => {
  test('R-T53 ⑤ 창 밖(T−11분)에 시작한 첫 묶음 5장은 호출마다 1분이 흘러 중간에 창이 열려도 모두 보내고, 그다음 틱의 새 묶음(남은 5장)은 미룬다', async () => {
    let w!: ReturnType<typeof world>;
    w = world({ targets: Array.from({ length: 10 }, (_, i) => target(i + 1)), nowMs: T - 11 * MIN, firstBatch: 5, onCall: () => w.advance(MIN) });
    w.source.opens = [{ eventId: OTHER, opensAtMs: T, scale: 'MEDIUM' }];
    await w.start();
    // 2번째 호출(T−10분)부터 창 안이지만 묶음은 끝까지 간다
    expect(w.calls.map((c) => c.atMs)).toEqual([T - 11 * MIN, T - 10 * MIN, T - 9 * MIN, T - 8 * MIN, T - 7 * MIN]);
    await w.service.runDue();
    expect(w.calls).toHaveLength(5);
    const after = await w.service.get(REQUEST);
    expect(after.status).toBe('RUNNING');
    expect(after.onsaleDeferral).toEqual({ sinceMs: T - 6 * MIN, untilMs: T + 60 * MIN });
    expect((await w.store.items(REQUEST)).filter((i) => i.status === 'PENDING')).toHaveLength(5);
  });
});

describe('R-T53 ⑥ 재개도 같은 규칙', () => {
  test('R-T53 ⑥ 창 밖에 확정·수동 일시정지한 뒤 창 안(T)에 재개하면 상태는 RUNNING이지만 호출 0이고 미룸(T ~ T+60분)이 남는다', async () => {
    const w = world({ targets: [target(1), target(2)], nowMs: T - 30 * MIN, firstBatch: 0 });
    w.source.opens = [{ eventId: OTHER, opensAtMs: T, scale: 'LARGE' }];
    await w.start();
    await w.service.pause({ requestId: REQUEST, reason: '확인' });
    w.at(T);
    const resumed = await w.service.resume({ requestId: REQUEST, reason: '재개' });
    expect(w.calls).toEqual([]);
    expect(resumed.status).toBe('RUNNING');
    expect(resumed.onsaleDeferral).toEqual({ sinceMs: T, untilMs: T + 60 * MIN });
  });
});

describe('R-T53 ⑦ 미루는 시간은 최대 70분', () => {
  test('R-T53 ⑦ 대형 오픈이 50분마다 이어져 창이 끊기지 않아도 T−10분에 미룬 요청은 T+60분 −1ms까지만 기다리고 T+60분에 보낸다. 그 뒤 창이 이어지는 동안은 다시 미루지 않는다', async () => {
    const w = world({ targets: [target(1), target(2)], nowMs: T - 10 * MIN, firstBatch: 1 });
    w.source.opens = Array.from({ length: 6 }, (_, k) => ({ eventId: id(0xb0 + k), opensAtMs: T + k * 50 * MIN, scale: 'LARGE' as const }));
    const started = await w.start();
    expect(started.onsaleDeferral).toEqual({ sinceMs: T - 10 * MIN, untilMs: T + 60 * MIN });
    w.at(T + 60 * MIN - 1);
    await w.service.runDue();
    expect(w.calls).toEqual([]);
    w.at(T + 60 * MIN);
    await w.service.runDue();
    expect(w.calls.map((c) => c.atMs)).toEqual([T + 60 * MIN, T + 60 * MIN]);
    expect((await w.service.get(REQUEST)).status).toBe('COMPLETED');
  });
});

describe('R-T53 ⑧ 일정을 읽지 못할 때', () => {
  test('R-T53 ⑧ 읽기가 실패하면 마지막으로 읽은 일정으로 판정해 계속 미루고, SEV3 경보(ONSALE_CALENDAR_UNAVAILABLE)는 실패가 이어지는 동안 한 번이다', async () => {
    const w = world({ targets: [target(1)], nowMs: T - 5 * MIN });
    w.source.opens = [{ eventId: OTHER, opensAtMs: T, scale: 'LARGE' }];
    await w.start();
    expect(w.alert.raised).toEqual([]);
    w.source.fail = true;
    // 1분 뒤 다른 회차의 확정: 일정을 다시 읽으려다 실패하고, 마지막 일정(T 대형)으로 미룬다
    w.at(T + 2 * MIN);
    const second = await w.start(REQUEST2, EVENT2);
    expect(second.onsaleDeferral).toEqual({ sinceMs: T + 2 * MIN, untilMs: T + 60 * MIN });
    w.at(T + 4 * MIN);
    const third = await w.start(REQUEST3, EVENT3);
    expect(third.onsaleDeferral).toEqual({ sinceMs: T + 4 * MIN, untilMs: T + 60 * MIN });
    expect(w.calls).toEqual([]);
    expect(w.source.reads.length).toBeGreaterThanOrEqual(3);
    expect(w.alert.raised.map((a) => ({ reason: a.reason, severity: a.severity, requestId: a.requestId, detail: a.detail }))).toEqual([
      { reason: 'ONSALE_CALENDAR_UNAVAILABLE', severity: 'SEV3', requestId: REQUEST2, detail: { fallback: 'last-schedule' } },
    ]);
  });

  test('R-T53 ⑧ 한 번도 읽지 못했으면 미루지 않고 보내며 SEV3(fallback none)를 낸다', async () => {
    const w = world({ targets: [target(1), target(2)], nowMs: T });
    w.source.fail = true;
    const started = await w.start();
    expect(w.calls).toHaveLength(2);
    expect(started.status).toBe('COMPLETED');
    expect(w.alert.raised.map((a) => ({ reason: a.reason, severity: a.severity, detail: a.detail }))).toEqual([{ reason: 'ONSALE_CALENDAR_UNAVAILABLE', severity: 'SEV3', detail: { fallback: 'none' } }]);
  });
});
