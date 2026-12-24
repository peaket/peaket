// 회차 취소 일괄 환불 GAT-130 잔여(자동 정지·연기 신청 창·백그라운드 실행기·팬 알림) 단위 시험.
// 정본: docs/features/transfer-refund.md §5. 저장소·결제사는 메모리 대역으로 둔다.
// 자동 정지(1분 창·연속 실패·실패 금액), 신청 창 열기·닫기, 실행기 틱이 남은 항목을 이어 받는지, 팬 알림 Outbox 값을 본다.
// 실제 PostgreSQL이 필요한 몫은 test-int/event-refund*.int.test.ts가 본다.
import { describe, expect, test } from 'vitest';
import { MemoryEventRefundAttemptStore, MemoryEventRefundStore } from '../src/modules/refund/adapters/memory-event-refund-store.js';
import { OutboxEventRefundFanNotifier } from '../src/modules/refund/adapters/outbox-event-refund-fan-notifier.js';
import { CancelTicketEventRefund } from '../src/modules/refund/application/cancel-ticket-event-refund.js';
import type { CancelTicket } from '../src/modules/refund/application/cancel-ticket.js';
import { EventRefundService } from '../src/modules/refund/application/event-refund-service.js';
import type { EventRefundAlert, EventRefundCanceller, EventRefundFailureNotice, EventRefundTargets } from '../src/modules/refund/domain/event-refund-ports.js';
import { compensationAmount, eventRefundCancellationId, progressOf, type EventRefundAttempt, type EventRefundTarget } from '../src/modules/refund/domain/event-refund.js';

const NOW = Date.parse('2026-11-15T01:00:00.000Z');
const DAY = 86_400_000;
const REQUEST = '0193a000-0000-7000-8000-000000000001';
const EVENT = '0193a000-0000-7000-8000-000000000002';
const T1 = '0193a000-0000-7000-8000-000000000011';
const T2 = '0193a000-0000-7000-8000-000000000012';

const target = (ticketId: string, over: Partial<EventRefundTarget> = {}): EventRefundTarget => ({
  orderId: `order-${ticketId}`,
  ticketId,
  seatId: `seat-${ticketId}`,
  payerAccountId: '0193a000-0000-7000-8000-000000000007',
  ticketPrice: 10_000,
  bookedAtMs: NOW - DAY,
  saleEndsAtMs: NOW + 7 * DAY,
  pg: 'TOSS',
  ...over,
});

const fixture = (o: { targets?: EventRefundTarget[]; outcomes?: Array<'REFUNDED' | 'REFUND_PENDING' | 'FAILED'>; attempts?: MemoryEventRefundAttemptStore; alert?: EventRefundAlert; fan?: boolean; concurrency?: number } = {}) => {
  let now = NOW;
  const store = new MemoryEventRefundStore();
  const attempts = o.attempts ?? new MemoryEventRefundAttemptStore();
  const calls: Parameters<EventRefundCanceller['cancel']>[] = [];
  const notices: Parameters<EventRefundFailureNotice['open']>[0][] = [];
  const raises: Parameters<EventRefundAlert['raise']>[0][] = [];
  let i = 0;
  const outcomes = o.outcomes ?? [];
  const canceller: EventRefundCanceller = {
    cancel: async (t, q) => {
      calls.push([t, q]);
      const status = outcomes[i++] ?? 'REFUNDED';
      return status === 'FAILED' ? { status, error: 'REJECTED' } : { status };
    },
  };
  const targets: EventRefundTargets = { list: async () => o.targets ?? [target(T1)] };
  const service = new EventRefundService({
    store,
    targets,
    canceller,
    attempts,
    ...(o.fan === false ? {} : { fanNotifier: new OutboxEventRefundFanNotifier() }),
    notice: { open: async (q) => void notices.push(q) },
    alert: o.alert ?? { raise: async (q) => void raises.push(q) },
    nowMs: () => now,
    deadlineMs: () => now + 5_000,
    concurrency: o.concurrency ?? 2,
  });
  return { store, attempts, service, calls, notices, raises, setNow: (ms: number) => (now = ms) };
};

const seed = (attempts: MemoryEventRefundAttemptStore, rows: Array<Partial<EventRefundAttempt> & { outcome: EventRefundAttempt['outcome']; amount?: number; atMs?: number }>) => {
  for (const r of rows) {
    attempts.attempts.push({ requestId: REQUEST, ticketId: T1, pg: 'TOSS', amount: r.amount ?? 10_000, outcome: r.outcome, atMs: r.atMs ?? NOW - 1_000 });
  }
};

const start = (service: EventRefundService, over: Record<string, unknown> = {}) =>
  service.start({ eventId: EVENT, requestId: REQUEST, fault: 'ORGANIZER', ruledBy: 'commander-1', confirmedBy: 'operator-2', ...over });

describe('GAT-130 자동 정지', () => {
  test('R-T9_1분_창_실패율_5퍼센트면_그_결제사_몫을_멈추고_경보를_남긴다', async () => {
    const attempts = new MemoryEventRefundAttemptStore();
    seed(attempts, [...Array.from({ length: 19 }, () => ({ outcome: 'SUCCESS' as const })), { outcome: 'FAILURE' as const }]);
    const f = fixture({ attempts });
    const r = await start(f.service);
    expect(f.calls).toHaveLength(0);
    expect(r.status).toBe('PAUSED');
    expect(r.progress.perPg[0]).toMatchObject({ pg: 'TOSS', state: 'PAUSED', pauseReason: 'AUTO_FAILURE_RATE' });
    expect(f.raises[0]).toMatchObject({ severity: 'SEV2', reason: 'AUTO_FAILURE_RATE', pg: 'TOSS' });
    expect(f.raises[0]!.detail).toMatchObject({ failureRateBp: 500 });
  });

  test('R-T9_연속_실패_20건이면_멈춘다', async () => {
    const attempts = new MemoryEventRefundAttemptStore();
    seed(attempts, Array.from({ length: 20 }, () => ({ outcome: 'FAILURE' as const, atMs: NOW - 120_000 })));
    const f = fixture({ attempts });
    const r = await start(f.service);
    expect(f.calls).toHaveLength(0);
    expect(r.progress.perPg[0]).toMatchObject({ state: 'PAUSED', pauseReason: 'AUTO_CONSECUTIVE_FAILURES' });
  });

  test('R-T9_1분_창_실패_금액_500만원이면_멈춘다', async () => {
    const attempts = new MemoryEventRefundAttemptStore();
    seed(attempts, [...Array.from({ length: 99 }, () => ({ outcome: 'SUCCESS' as const })), { outcome: 'FAILURE' as const, amount: 6_000_000 }]);
    const f = fixture({ attempts });
    const r = await start(f.service);
    expect(f.calls).toHaveLength(0);
    expect(r.progress.perPg[0]).toMatchObject({ state: 'PAUSED', pauseReason: 'AUTO_FAILED_AMOUNT' });
  });

  test('R-T22 ④_업무_거절률_5퍼센트면_작업_전체를_멈춘다', async () => {
    const attempts = new MemoryEventRefundAttemptStore();
    seed(attempts, [...Array.from({ length: 94 }, () => ({ outcome: 'SUCCESS' as const })), ...Array.from({ length: 6 }, () => ({ outcome: 'REJECT' as const }))]);
    const f = fixture({ attempts, targets: [target(T1), target(T2, { pg: 'PORTONE' })] });
    const r = await start(f.service);
    expect(f.calls).toHaveLength(0);
    expect(r.status).toBe('PAUSED');
    expect(r.progress.perPg.map((p) => [p.pg, p.pauseReason])).toEqual([
      ['PORTONE', 'AUTO_REJECT_RATE'],
      ['TOSS', 'AUTO_REJECT_RATE'],
    ]);
  });

  test('R-T22 ②_자동_정지_뒤_수동_재개는_남은_호출을_다시_시도한다', async () => {
    const attempts = new MemoryEventRefundAttemptStore();
    seed(attempts, [...Array.from({ length: 19 }, () => ({ outcome: 'SUCCESS' as const })), { outcome: 'FAILURE' as const }]);
    const f = fixture({ attempts, outcomes: ['REFUNDED'] });
    await start(f.service);
    attempts.attempts.length = 0;
    const resumed = await f.service.resume({ requestId: REQUEST, pg: 'TOSS', reason: '결제사 정상 확인' });
    expect(f.calls).toHaveLength(1);
    expect(resumed.status).toBe('COMPLETED');
  });

  test('R-T9 한 결제사 몫이 스스로 멈춰도 작업은 RUNNING으로 다른 결제사 몫을 계속 환급하고, 남은 몫이 모두 멈추면 PAUSED다', async () => {
    const attempts = new MemoryEventRefundAttemptStore();
    seed(attempts, Array.from({ length: 20 }, () => ({ outcome: 'FAILURE' as const })));
    const f = fixture({ attempts, targets: [target(T1), target(T2, { pg: 'PORTONE' })], outcomes: ['REFUND_PENDING'] });
    const started = await start(f.service);
    expect(f.calls.map(([t]) => t.pg)).toEqual(['PORTONE']);
    expect(started.status).toBe('RUNNING');
    expect(started.progress.perPg.map((p) => [p.pg, p.state])).toEqual([['PORTONE', 'RUNNING'], ['TOSS', 'PAUSED']]);

    f.setNow(NOW + 60_000);
    await f.service.runDue();
    expect(f.calls.map(([t]) => t.pg)).toEqual(['PORTONE', 'PORTONE']);
    const after = await f.service.get(REQUEST);
    expect(after.status).toBe('PAUSED');
    expect(after.progress).toMatchObject({ total: 2, done: 1 });
  });

  test('R-T22 ② 결제사 몫 하나만 멈추면 그 몫만 새 호출이 없고 다른 몫은 이어지며, 재개하면 남은 몫을 끝낸다', async () => {
    const f = fixture({ targets: [target(T1), target(T2, { pg: 'PORTONE' })], outcomes: ['REFUND_PENDING', 'REFUND_PENDING'] });
    await start(f.service);
    const paused = await f.service.pause({ requestId: REQUEST, pg: 'TOSS', reason: '토스만 확인' });
    expect(paused.status).toBe('RUNNING');
    expect(paused.progress.perPg.map((p) => [p.pg, p.state, p.pauseReason])).toEqual([['PORTONE', 'RUNNING', undefined], ['TOSS', 'PAUSED', 'MANUAL']]);

    f.setNow(NOW + 60_000);
    await f.service.runDue();
    expect(f.calls.slice(2).map(([t]) => t.pg)).toEqual(['PORTONE']);
    expect((await f.service.get(REQUEST)).status).toBe('PAUSED');

    const resumed = await f.service.resume({ requestId: REQUEST, pg: 'TOSS', reason: '확인 끝' });
    expect(f.calls.slice(3).map(([t]) => t.pg)).toEqual(['TOSS']);
    expect(resumed).toMatchObject({ status: 'COMPLETED', progress: { total: 2, done: 2 } });
  });

  test('R-T22 ①_작업_전체를_수동으로_멈추면_새_호출을_보내지_않는다', async () => {
    const f = fixture({ outcomes: ['REFUND_PENDING', 'REFUND_PENDING'] });
    await start(f.service);
    const calls = f.calls.length;
    const paused = await f.service.pause({ requestId: REQUEST, reason: '작업 전체 정지' });
    expect(paused.status).toBe('PAUSED');
    expect(paused.progress.perPg[0]).toMatchObject({ state: 'PAUSED', pauseReason: 'MANUAL' });
    expect(await f.service.runDue()).toMatchObject({ processed: 0 });
    expect(f.calls).toHaveLength(calls);
  });

  test('TEST03_4.9%_경계인_100건_중_4실패는_멈추지_않는다', async () => {
    const attempts = new MemoryEventRefundAttemptStore();
    seed(attempts, [...Array.from({ length: 96 }, () => ({ outcome: 'SUCCESS' as const })), ...Array.from({ length: 4 }, () => ({ outcome: 'FAILURE' as const }))]);
    const f = fixture({ attempts });
    const r = await start(f.service);
    expect(f.calls).toHaveLength(1);
    expect(r.status).toBe('COMPLETED');
  });

  test('TEST03_19연속실패는_멈추지_않고_20번째에서_멈춘다', async () => {
    const attempts = new MemoryEventRefundAttemptStore();
    seed(attempts, Array.from({ length: 19 }, () => ({ outcome: 'FAILURE' as const })));
    const f = fixture({ attempts });
    const r = await start(f.service);
    expect(f.calls).toHaveLength(1);
    expect(r.status).toBe('COMPLETED');

    const attempts2 = new MemoryEventRefundAttemptStore();
    seed(attempts2, Array.from({ length: 19 }, () => ({ outcome: 'FAILURE' as const })));
    const targets = Array.from({ length: 5 }, (_, i) => target(`0193a000-0000-7000-8000-00000000003${i}`));
    const g = fixture({ attempts: attempts2, targets, outcomes: ['FAILED'], concurrency: 1 });
    const paused = await start(g.service);
    expect(g.calls).toHaveLength(1);
    expect(paused.status).toBe('PAUSED');
    expect(paused.progress.perPg[0]).toMatchObject({ state: 'PAUSED', pauseReason: 'AUTO_CONSECUTIVE_FAILURES' });
  });

  test('R-T22 ⑤_재개_뒤에도_자동_정지_기준이_남아_있으면_바로_다시_멈춘다', async () => {
    const attempts = new MemoryEventRefundAttemptStore();
    seed(attempts, [...Array.from({ length: 19 }, () => ({ outcome: 'SUCCESS' as const })), { outcome: 'FAILURE' as const }]);
    const f = fixture({ attempts });
    await start(f.service);
    const resumed = await f.service.resume({ requestId: REQUEST, pg: 'TOSS', reason: '일단 재개' });
    expect(resumed.status).toBe('PAUSED');
    expect(f.calls).toHaveLength(0);
  });

  test('R-T22 ⑥ 멈춘 지 1시간마다 다시 알리고, 멈춘 채 기준을 다시 세거나 재개한 뒤에는 앞 멈춤을 알리지 않는다', async () => {
    const attempts = new MemoryEventRefundAttemptStore();
    seed(attempts, Array.from({ length: 20 }, () => ({ outcome: 'FAILURE' as const })));
    const f = fixture({ attempts });
    await start(f.service);
    expect(f.raises.map((r) => r.nowMs)).toEqual([NOW]);

    const HOUR = 3_600_000;
    for (const at of [HOUR - 1, HOUR, HOUR + 10_000, 2 * HOUR - 1, 2 * HOUR + 5]) {
      f.setNow(NOW + at);
      await f.service.runDue();
    }
    // 경보의 시각은 멈춘 때부터 센 정시다. ops-svc가 같은 알림을 하나로 모은다(리더가 바뀌어 다시 보내도 늘지 않는다)
    expect(f.raises.slice(1)).toEqual([
      expect.objectContaining({ pg: 'TOSS', severity: 'SEV2', reason: 'AUTO_CONSECUTIVE_FAILURES', nowMs: NOW + HOUR, detail: { pausedAt: new Date(NOW).toISOString(), pausedHours: 1 } }),
      expect.objectContaining({ pg: 'TOSS', severity: 'SEV2', reason: 'AUTO_CONSECUTIVE_FAILURES', nowMs: NOW + 2 * HOUR, detail: { pausedAt: new Date(NOW).toISOString(), pausedHours: 2 } }),
    ]);

    // 사람이 다시 멈춰도 멈춘 시각은 처음 그대로이고 사유만 바뀐다
    await f.service.pause({ requestId: REQUEST, reason: '확인 중' });
    f.setNow(NOW + 3 * HOUR);
    await f.service.runDue();
    expect(f.raises.at(-1)).toMatchObject({ reason: 'MANUAL', nowMs: NOW + 3 * HOUR, detail: { pausedHours: 3 } });

    attempts.attempts.length = 0;
    const alerts = f.raises.length;
    expect((await f.service.resume({ requestId: REQUEST, reason: '재개' })).status).toBe('COMPLETED');
    f.setNow(NOW + 5 * HOUR);
    await f.service.runDue();
    expect(f.raises).toHaveLength(alerts);
  });

  test('R-T22 ⑥ 결제사 몫 하나만 멈춰도 그 몫을 1시간마다 알리고, 다른 몫의 환급은 이어진다', async () => {
    const f = fixture({ targets: [target(T1), target(T2, { pg: 'PORTONE' })], outcomes: ['REFUND_PENDING', 'REFUND_PENDING'] });
    await start(f.service);
    await f.service.pause({ requestId: REQUEST, pg: 'TOSS', reason: '토스 확인' });
    f.setNow(NOW + 3_600_000);
    await f.service.runDue();
    expect(f.raises.map((r) => [r.pg, r.reason])).toEqual([['TOSS', 'MANUAL']]);
  });

  test('GAT130_결과_모름이_5번째에_닿으면_FAILED와_CS_알림으로_끝내고_더_부르지_않는다', async () => {
    const f = fixture({ outcomes: ['REFUND_PENDING', 'REFUND_PENDING', 'REFUND_PENDING', 'REFUND_PENDING', 'REFUND_PENDING', 'REFUNDED'] });
    let r = await start(f.service);
    for (let i = 0; i < 4; i++) r = await f.service.resume({ requestId: REQUEST });
    expect(r).toMatchObject({ status: 'COMPLETED', progress: { total: 1, done: 0, failed: 1 } });
    const item = (await f.store.items(REQUEST))[0]!;
    expect(item).toMatchObject({ status: 'FAILED', attempts: 5, lastError: 'refund-pending' });
    expect(f.notices).toHaveLength(1);
    expect(f.notices[0]).toMatchObject({ requestId: REQUEST, ticketId: T1, attempts: 5, lastError: 'refund-pending' });
    expect(f.calls).toHaveLength(5);
    await expect(f.service.resume({ requestId: REQUEST })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(f.calls).toHaveLength(5);
  });
});

describe('GAT-130 연기 신청 창', () => {
  test('GAT130_연기는_신청한_티켓만_환급하고_창이_닫히면_미신청을_NOT_APPLIED로_끝낸다', async () => {
    const f = fixture({ targets: [target(T1), target(T2)] });
    const r = await start(f.service, { kind: 'POSTPONE', postponedToMs: NOW + 7 * DAY, refundWindowClosesAtMs: NOW + 3 * DAY });
    expect(r.status).toBe('REFUND_WINDOW');
    expect(r.progress.perPg[0]).toMatchObject({ state: 'REFUND_WINDOW', notApplied: 0 });
    expect(f.calls).toHaveLength(0);
    const applied = await f.service.apply({ requestId: REQUEST, ticketId: T1 });
    expect(applied.progress).toMatchObject({ total: 2, done: 1, notApplied: 0 });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]![1].reason).toBe('EVENT_POSTPONED');
    const closed = await f.service.closeWindow({ requestId: REQUEST, closedBy: 'commander-1', reason: '신청 기한 종료' });
    expect(closed.status).toBe('COMPLETED');
    expect(closed.progress).toMatchObject({ total: 2, done: 1, notApplied: 1 });
    expect(closed.progress.perPg[0]).toMatchObject({ state: 'COMPLETED', notApplied: 1 });
    await expect(f.service.apply({ requestId: REQUEST, ticketId: T2 })).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  test('GAT130_신청_창이_지나면_백그라운드_실행기가_닫고_신청_건은_이어서_환급한다', async () => {
    const f = fixture({ targets: [target(T1), target(T2)] });
    await start(f.service, { kind: 'POSTPONE', postponedToMs: NOW + 7 * DAY, refundWindowClosesAtMs: NOW + 3 * DAY });
    await f.service.apply({ requestId: REQUEST, ticketId: T1 });
    f.setNow(NOW + 4 * DAY);
    const tick = await f.service.runDue();
    expect(tick).toMatchObject({ closedWindows: 1 });
    const after = await f.service.get(REQUEST);
    expect(after.status).toBe('COMPLETED');
    expect(after.progress).toMatchObject({ total: 2, done: 1, notApplied: 1 });
  });

  test('GAT130_창이_닫히는_같은_밀리초에는_신청을_받지_않고_실행기가_닫는다', async () => {
    const f = fixture({ targets: [target(T1), target(T2)] });
    await start(f.service, { kind: 'POSTPONE', postponedToMs: NOW + 7 * DAY, refundWindowClosesAtMs: NOW + 3 * DAY });
    f.setNow(NOW + 3 * DAY);
    await expect(f.service.apply({ requestId: REQUEST, ticketId: T2 })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(f.calls).toHaveLength(0);
    expect(await f.service.runDue()).toMatchObject({ closedWindows: 1 });
    const after = await f.service.get(REQUEST);
    expect(after.status).toBe('COMPLETED');
    expect(after.progress).toMatchObject({ total: 2, done: 0, notApplied: 2 });
    expect(after.progress.perPg[0]).toMatchObject({ state: 'COMPLETED', notApplied: 2 });
  });

  test('GAT130_같은_요청_ID로_종류를_바꾸면_409다', async () => {
    const f = fixture();
    await start(f.service);
    await expect(start(f.service, { kind: 'POSTPONE', postponedToMs: NOW + DAY })).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('GAT-130 백그라운드 실행기·팬 알림', () => {
  test('GAT130_결과_모름은_다음_재시도_시각_전에는_실행기가_건드리지_않는다', async () => {
    const f = fixture({ outcomes: ['REFUND_PENDING', 'REFUNDED'] });
    const r = await start(f.service);
    expect(r.status).toBe('RUNNING');
    expect(r.progress).toMatchObject({ total: 1, done: 0 });
    expect(await f.service.runDue()).toMatchObject({ processed: 0 });
    f.setNow(NOW + 61_000);
    expect(await f.service.runDue()).toMatchObject({ processed: 1 });
    expect((await f.service.get(REQUEST)).status).toBe('COMPLETED');
  });

  test('GAT130_팬_알림은_Outbox에_확정·환급_완료를_남긴다', async () => {
    const f = fixture();
    await start(f.service);
    const types = f.store.outbox.map((m) => (JSON.parse(Buffer.from(m.payload).toString('utf8')) as { type: string }).type);
    expect(types).toEqual(['EVENT_CANCELLATION_CONFIRMED', 'REFUNDED']);
    const refunded = JSON.parse(Buffer.from(f.store.outbox[1]!.payload).toString('utf8')) as { refundAmount: number; eventKey: string };
    expect(refunded.refundAmount).toBe(10_000);
    expect(refunded.eventKey).toBeTruthy();
  });

  test('GAT130_환급_실패는_CS_알림과_팬_실패_알림을_함께_남긴다', async () => {
    const f = fixture({ outcomes: ['FAILED'] });
    await start(f.service);
    expect(f.notices).toHaveLength(1);
    const types = f.store.outbox.map((m) => (JSON.parse(Buffer.from(m.payload).toString('utf8')) as { type: string }).type);
    expect(types).toContain('REFUND_FAILED');
  });

  test('GAT130_연기_확정_알림은_바뀐_일시와_신청_창_닫힘을_싣는다', async () => {
    const f = fixture({ targets: [target(T1)] });
    await start(f.service, { kind: 'POSTPONE', postponedToMs: NOW + 7 * DAY, refundWindowClosesAtMs: NOW + 3 * DAY });
    const msg = JSON.parse(Buffer.from(f.store.outbox[0]!.payload).toString('utf8')) as { type: string; postponedTo: string; refundWindowClosesAt: string };
    expect(msg.type).toBe('EVENT_POSTPONED');
    expect(msg.postponedTo).toBe(new Date(NOW + 7 * DAY).toISOString());
    expect(msg.refundWindowClosesAt).toBe(new Date(NOW + 3 * DAY).toISOString());
  });

  test('GAT130_같은_요청_티켓의_취소_ID는_재시도에도_같고_티켓마다_다르다', () => {
    expect(eventRefundCancellationId(REQUEST, T1)).toBe(eventRefundCancellationId(REQUEST, T1));
    expect(eventRefundCancellationId(REQUEST, T1)).not.toBe(eventRefundCancellationId(REQUEST, T2));
  });

  test('GAT130_배상금은_10퍼센트_올림이고_불가항력은_0이다', () => {
    expect(compensationAmount(33_333, 'ORGANIZER')).toBe(3_334);
    expect(compensationAmount(33_333, 'CONTENT_CHANGE')).toBe(3_334);
    expect(compensationAmount(33_333, 'FORCE_MAJEURE')).toBe(0);
  });

  test('GAT130_진행률은_NOT_APPLIED를_결제사_몫과_전체에_센다', () => {
    const p = progressOf([
      { requestId: REQUEST, orderId: 'o1', ticketId: T1, cancellationId: 'c1', pg: 'TOSS', status: 'REFUNDED', attempts: 0 },
      { requestId: REQUEST, orderId: 'o2', ticketId: T2, cancellationId: 'c2', pg: 'TOSS', status: 'NOT_APPLIED', attempts: 0 },
    ]);
    expect(p).toMatchObject({ total: 2, done: 1, notApplied: 1, perPg: [{ pg: 'TOSS', done: 1, notApplied: 1 }] });
  });

  test('GAT130_신청과_창_닫기는_먼저_온_쪽만_남긴다', async () => {
    const f = fixture({ targets: [target(T1), target(T2)] });
    await start(f.service, { kind: 'POSTPONE', postponedToMs: NOW + 7 * DAY, refundWindowClosesAtMs: NOW + 3 * DAY });
    expect(await f.store.markApplied(REQUEST, T1, NOW)).toBe(true);
    expect(await f.store.markApplied(REQUEST, T1, NOW + 1)).toBe(false);
    await f.service.closeWindow({ requestId: REQUEST, closedBy: 'commander-1', reason: '기한 종료' });
    expect(await f.store.markApplied(REQUEST, T2, NOW + 2)).toBe(false);
    expect(await f.store.markNotApplied(REQUEST, T2)).toBe(false);
    expect((await f.store.items(REQUEST)).find((x) => x.ticketId === T1)).toMatchObject({ appliedAtMs: NOW });
    expect((await f.store.items(REQUEST)).find((x) => x.ticketId === T2)).toMatchObject({ status: 'NOT_APPLIED' });
  });

  test('GAT130_연기_취소_실행기는_EVENT_POSTPONED_사유를_그대로_넘긴다', async () => {
    let seen: Parameters<CancelTicket['execute']>[0] | undefined;
    const adapter = new CancelTicketEventRefund({
      execute: async (i: Parameters<CancelTicket['execute']>[0]) => {
        seen = i;
        return { status: 'ACCEPTED', cancellationId: i.cancellationId, refundAmount: 10_000, refundAfterEntryClose: false };
      },
    } as unknown as CancelTicket);
    const r = await adapter.cancel(target(T1), { requestId: REQUEST, cancellationId: '0193a000-0000-7000-8000-000000000099', reason: 'EVENT_POSTPONED', nowMs: NOW, deadlineMs: NOW + 1 });
    expect(r.status).toBe('REFUNDED');
    expect(seen?.reason).toBe('EVENT_POSTPONED');
  });

  test('B1-05_실행_중_수동_일시정지는_남은_호출을_멈추고_PAUSED를_덮지_않는다', async () => {
    const store = new MemoryEventRefundStore();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const firstStarted = new Promise<void>((r) => (started = r));
    const calls: string[] = [];
    const canceller: EventRefundCanceller = {
      cancel: async (t) => {
        calls.push(t.ticketId);
        if (calls.length === 1) {
          started();
          await gate;
        }
        return { status: 'REFUNDED' };
      },
    };
    const service = new EventRefundService({
      store,
      targets: { list: async () => [target(T1), target(T2)] },
      canceller,
      nowMs: () => NOW,
      deadlineMs: () => NOW + 5_000,
      concurrency: 1,
    });
    const running = start(service);
    await firstStarted;
    expect((await service.pause({ requestId: REQUEST, reason: '수동 정지' })).status).toBe('PAUSED');
    release();
    const r = await running;
    expect(calls).toEqual([T1]);
    expect(r.status).toBe('PAUSED');
    expect(r.progress).toMatchObject({ total: 2, done: 1 });
    expect((await store.items(REQUEST)).map((i) => i.status)).toEqual(['REFUNDED', 'PENDING']);
  });
});

describe('GAT-130 신청 창 경계', () => {
  test('창이 닫히기 1ms 전에는 신청을 받고 그 티켓만 환급한다', async () => {
    const f = fixture({ targets: [target(T1), target(T2)] });
    await start(f.service, { kind: 'POSTPONE', postponedToMs: NOW + 7 * DAY, refundWindowClosesAtMs: NOW + 3 * DAY });
    f.setNow(NOW + 3 * DAY - 1);
    const applied = await f.service.apply({ requestId: REQUEST, ticketId: T1 });
    expect(applied.status).toBe('REFUND_WINDOW');
    expect(applied.progress).toMatchObject({ total: 2, done: 1, notApplied: 0 });
    expect(applied.progress.perPg[0]).toMatchObject({ state: 'REFUND_WINDOW', done: 1 });
    expect(f.calls).toHaveLength(1);
  });

  test('실행기는 창이 닫히기 1ms 전에는 닫지 않고, 닫히는 밀리초에 닫는다', async () => {
    const f = fixture({ targets: [target(T1), target(T2)] });
    await start(f.service, { kind: 'POSTPONE', postponedToMs: NOW + 7 * DAY, refundWindowClosesAtMs: NOW + 3 * DAY });
    f.setNow(NOW + 3 * DAY - 1);
    expect(await f.service.runDue()).toMatchObject({ closedWindows: 0 });
    expect((await f.service.get(REQUEST)).status).toBe('REFUND_WINDOW');
    f.setNow(NOW + 3 * DAY);
    expect(await f.service.runDue()).toMatchObject({ closedWindows: 1 });
    expect((await f.service.get(REQUEST)).status).toBe('COMPLETED');
  });

  test('사람이 창을 일찍 닫으면 미신청은 NOT_APPLIED로 끝나고 경보를 남긴다', async () => {
    const f = fixture({ targets: [target(T1), target(T2)] });
    await start(f.service, { kind: 'POSTPONE', postponedToMs: NOW + 7 * DAY, refundWindowClosesAtMs: NOW + 3 * DAY });
    await f.service.apply({ requestId: REQUEST, ticketId: T1 });
    f.setNow(NOW + DAY);
    const closed = await f.service.closeWindow({ requestId: REQUEST, closedBy: 'commander-1', reason: '신청 기한 조기 종료' });
    expect(closed.status).toBe('COMPLETED');
    expect(closed.progress).toMatchObject({ total: 2, done: 1, notApplied: 1 });
    expect(closed.progress.perPg[0]).toMatchObject({ state: 'COMPLETED', notApplied: 1 });
    expect(f.raises.at(-1)).toMatchObject({ severity: 'SEV3', reason: 'REFUND_WINDOW_CLOSED', detail: { closedBy: 'commander-1', notApplied: 1, total: 2 } });
    // 두 번째 닫기는 같은 결과를 돌려주고 아무것도 다시 하지 않는다
    expect(await f.service.closeWindow({ requestId: REQUEST, closedBy: 'commander-1', reason: '다시' })).toMatchObject({ status: 'COMPLETED' });
    expect(f.raises.filter((r) => r.reason === 'REFUND_WINDOW_CLOSED')).toHaveLength(1);
  });

  test('신청한 환급이 아직 결과를 모르면 창이 닫힌 뒤에도 RUNNING이고, 실행기가 이어서 끝낸다', async () => {
    const f = fixture({ targets: [target(T1), target(T2)], outcomes: ['REFUND_PENDING', 'REFUND_PENDING', 'REFUNDED'] });
    await start(f.service, { kind: 'POSTPONE', postponedToMs: NOW + 7 * DAY, refundWindowClosesAtMs: NOW + 3 * DAY });
    const applied = await f.service.apply({ requestId: REQUEST, ticketId: T1 });
    expect(applied.progress).toMatchObject({ total: 2, done: 0, notApplied: 0 });
    f.setNow(NOW + 3 * DAY);
    // 창을 닫는 같은 실행에서 이미 기한이 지난 T1 재시도도 한 번 한다(attempt 2)
    expect(await f.service.runDue()).toMatchObject({ closedWindows: 1, processed: 1 });
    // 미신청 T2는 끝났지만 T1이 아직 결과 모름이라 작업 전체는 끝나지 않았다
    const closed = await f.service.get(REQUEST);
    expect(closed.status).toBe('RUNNING');
    expect(closed.progress).toMatchObject({ total: 2, done: 0, failed: 0, notApplied: 1 });
    f.setNow(NOW + 3 * DAY + 5 * 60_000 + 1);
    expect(await f.service.runDue()).toMatchObject({ processed: 1 });
    expect((await f.service.get(REQUEST)).status).toBe('COMPLETED');
    expect((await f.service.get(REQUEST)).progress).toMatchObject({ total: 2, done: 1, notApplied: 1 });
  });

  test('신청 창의 기본 닫힘은 바뀐 공연 시작이고, 지금·바뀐 시작을 넘는 값은 INVALID다', async () => {
    const f = fixture();
    const r = await start(f.service, { kind: 'POSTPONE', postponedToMs: NOW + 7 * DAY });
    expect(r.refundWindowClosesAtMs).toBe(NOW + 7 * DAY);
    const other = fixture();
    await expect(start(other.service, { kind: 'POSTPONE', postponedToMs: NOW + 7 * DAY, refundWindowClosesAtMs: NOW + 8 * DAY })).rejects.toMatchObject({ code: 'INVALID' });
    const atNow = fixture();
    await expect(start(atNow.service, { kind: 'POSTPONE', postponedToMs: NOW + 7 * DAY, refundWindowClosesAtMs: NOW })).rejects.toMatchObject({ code: 'INVALID' });
    const pastStart = fixture();
    await expect(start(pastStart.service, { kind: 'POSTPONE', postponedToMs: NOW })).rejects.toMatchObject({ code: 'INVALID' });
    const noStart = fixture();
    await expect(start(noStart.service, { kind: 'POSTPONE' })).rejects.toMatchObject({ code: 'INVALID' });
  });

  test('취소(CANCEL) 요청에는 신청·창 닫기가 없고 CONFLICT다', async () => {
    const f = fixture();
    await start(f.service);
    await expect(f.service.apply({ requestId: REQUEST, ticketId: T1 })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(f.service.closeWindow({ requestId: REQUEST, closedBy: 'commander-1', reason: 'x' })).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('여러 회차의 환불이 함께 진행될 때의 실행기', () => {
  const requestId = (n: number) => `0193a000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`;
  const eventId = (n: number) => `0193a000-0000-7000-8000-0000000002${String(n).padStart(2, '0')}`;
  const ticketId = (n: number) => `0193a000-0000-7000-8000-0000000003${String(n).padStart(2, '0')}`;

  /** 회차 n의 대상은 표 n 한 장이다 */
  const rounds = (outcomeOf: (ticket: string) => 'REFUNDED' | 'REFUND_PENDING') => {
    let now = NOW;
    let broken: string | undefined;
    const store = new MemoryEventRefundStore();
    const raises: Parameters<EventRefundAlert['raise']>[0][] = [];
    const service = new EventRefundService({
      store,
      targets: {
        list: async (event: string) => {
          if (event === broken) throw new Error('대상 표를 읽지 못했다');
          return [target(ticketId(Number(event.slice(-2))))];
        },
      },
      canceller: { cancel: async (t) => ({ status: outcomeOf(t.ticketId) }) },
      alert: { raise: async (q) => void raises.push(q) },
      nowMs: () => now,
      deadlineMs: () => now + 5_000,
    });
    const begin = (n: number, over: Record<string, unknown> = {}) => service.start({ requestId: requestId(n), eventId: eventId(n), fault: 'ORGANIZER', ruledBy: 'commander-1', confirmedBy: 'operator-2', ...over });
    return { service, raises, begin, setNow: (ms: number) => (now = ms), breakRound: (n: number) => (broken = eventId(n)) };
  };
  const postpone = { kind: 'POSTPONE', postponedToMs: NOW + 7 * DAY, refundWindowClosesAtMs: NOW + 3 * DAY };

  test('신청을 기다리는 연기 회차가 한 틱의 몫(20건)을 넘어도 다른 회차의 남은 환급이 이어진다', async () => {
    let settled = false;
    const f = rounds(() => (settled ? 'REFUNDED' : 'REFUND_PENDING'));
    for (let n = 1; n <= 25; n += 1) expect((await f.begin(n, postpone)).status).toBe('REFUND_WINDOW');
    expect((await f.begin(26)).status).toBe('RUNNING');
    settled = true;
    f.setNow(NOW + 60_000);
    await f.service.runDue();
    await f.service.runDue();
    expect((await f.service.get(requestId(26))).status).toBe('COMPLETED');
  });

  test('한 회차의 처리가 던져도 다른 회차의 환급은 이어지고, 실패는 틱의 실패로 올라간다', async () => {
    let settled = false;
    const f = rounds(() => (settled ? 'REFUNDED' : 'REFUND_PENDING'));
    await f.begin(1);
    await f.begin(2);
    settled = true;
    f.breakRound(1);
    f.setNow(NOW + 60_000);
    await expect(f.service.runDue()).rejects.toThrow('대상 표를 읽지 못했다');
    expect((await f.service.get(requestId(2))).status).toBe('COMPLETED');
  });

  test('신청 창을 닫은 회차는 환급이 남아 있어도 창 닫힘을 한 번만 알린다', async () => {
    const f = rounds(() => 'REFUND_PENDING');
    await f.begin(1, postpone);
    await f.service.apply({ requestId: requestId(1), ticketId: ticketId(1) });
    for (const at of [0, 10_000, 120_000]) {
      f.setNow(NOW + 3 * DAY + at);
      await f.service.runDue();
    }
    expect((await f.service.get(requestId(1))).status).toBe('RUNNING');
    expect(f.raises.filter((r) => r.reason === 'REFUND_WINDOW_CLOSED')).toHaveLength(1);
  });
});
