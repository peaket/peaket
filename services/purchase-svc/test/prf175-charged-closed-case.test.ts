// PRF-175(BAT-012) 닫힌 주문에 과금(CHARGED_ON_CLOSED_ORDER) CS 건 생산자의 단위 시험.
// 정본: docs/features/payment.md §2 '닫힌 주문에 과금'(CS 처리함 건과 '시스템 잘못이 확인된 환불'로 닫는 길은 TICKET_NOT_ISSUED와 같은 꼴),
// ADR-0106 결정 3, ADR-0400(이 단계가 정한 [가정]: 대상 = 주문 ID, category = 과금 사건 종류, 고정 eventKey, 후보 표 0046).
// 결제 결과 반영(ApplyPaymentResult)은 진짜이고, 포트(읽기·쓰기·세션·Saga·로그)는 기존 결과 시험의 가짜(ResultFakes)를 쓴다.
// 후보 저장소는 ChargedClosedCaseOutbox를 implements한 메모리 가짜이고, 같은 약속을 test-int/charged-closed-case.int.test.ts가 Drizzle로 본다.
// PRF-175 S-01~S-03(시험 담당 claude-wave-cs-test-prf175, 계획 docs/review/plans/PRF-175.md §5): 닫힌 셋 × 과금 둘의 여섯 칸과 후보를 남기지 않는 조합,
// 틱 끝 열기의 장애 주입(앞 행 실패·후보 읽기 실패·연 시각 쓰기 실패)과 한 틱 100건(ADR-0400 결정 3), 실제 지표, ops 받는 층과 짝인 본문 표(fixtures/charged-closed-case-body.json).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { fakeClock, isTransientError, PlatformMetrics, type ExternalHttpClient, type ExternalRequest } from '@peaket/platform';
import { beforeEach, describe, expect, test } from 'vitest';
import { PromCsCaseSignals } from '../src/modules/refund/index.js';
import {
  ApplyPaymentResult,
  CHARGED_CLOSED_CASE_BATCH,
  ChargedClosedCaseRejected,
  ChargedClosedOrderCases,
  HttpChargedClosedOrderNotice,
  PaymentResultHeld,
  TicketIssueRunner,
  chargedClosedOrderEventKey,
  ticketNotIssuedEventKey,
  type ApplyPaymentResultOutcome,
  type ChargedClosedCaseOutbox,
  type ChargedClosedCaseTarget,
  type TicketIssueJob,
  type TicketIssueJobs,
} from '../src/modules/booking/index.js';
import { chargedClosedCaseContract } from './charged-closed-case-contract.js';
import { APPLY_NOW, ORDER_ID, paymentEvent, ResultFakes, resultOrder } from './payment-result-cases.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 운영 짝(DrizzleChargedClosedCases)의 주문 ID 검사와 같은 모양(대소문자 무시) */
const PAIR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isEpochMs = (v: number): boolean => Number.isSafeInteger(v) && v >= 0;

/**
 * 후보 표(charged_closed_order_case)의 메모리 짝: 주문 ID 기본 키, 같은 주문은 한 행, 열지 않은 것만 표시 시각·주문 ID 차례, 연 시각은 한 번만 적는다.
 * 입력 검사(UUID 아닌 주문 ID·정수 아닌 시각·limit < 1의 RangeError, UUID 아닌 연 표시는 false)도 운영 짝과 같다. 두 짝은 같은 계약 시험표
 * (charged-closed-case-contract.ts, PRF-175-FIX FX-10)를 돈다. 주문 외래 키(없는 주문 23503)는 DB만의 약속이라 짝이 흉내 내지 않고 TR-04 통합 시험이 본다
 */
class MemoryChargedClosedCases implements ChargedClosedCaseOutbox {
  readonly rows = new Map<string, { eventType: ChargedClosedCaseTarget['eventType']; detectedAtMs: number; openedAtMs?: number }>();
  failMark: Error | undefined;
  /** 장애 주입(PRF-175 S-02): 후보 읽기가 DB 오류 */
  failPending: Error | undefined;
  /** 장애 주입(PRF-175 S-02): 연 시각 쓰기를 이 횟수만큼 DB 오류로 */
  failMarkOpened = 0;
  async mark(q: { orderId: string; eventType: ChargedClosedCaseTarget['eventType']; nowMs: number }): Promise<boolean> {
    if (!PAIR_UUID.test(q.orderId)) throw new RangeError('orderId는 UUID다');
    if (q.eventType !== 'APPROVED' && q.eventType !== 'AWAITING_DEPOSIT') throw new RangeError(`eventType은 APPROVED·AWAITING_DEPOSIT이다: ${String(q.eventType)}`);
    if (!isEpochMs(q.nowMs)) throw new RangeError(`nowMs는 epoch ms 정수다: ${String(q.nowMs)}`);
    if (this.failMark) throw this.failMark;
    if (this.rows.has(q.orderId)) return false;
    this.rows.set(q.orderId, { eventType: q.eventType, detectedAtMs: q.nowMs });
    return true;
  }
  async pending(limit: number): Promise<readonly ChargedClosedCaseTarget[]> {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError(`limit은 1 이상의 정수다: ${String(limit)}`);
    if (this.failPending) throw this.failPending;
    // 같은 시각이면 주문 ID 차례(PostgreSQL uuid 비교와 같은 글자 단위 차례)
    return [...this.rows.entries()]
      .filter(([, r]) => r.openedAtMs === undefined)
      .sort((a, b) => a[1].detectedAtMs - b[1].detectedAtMs || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .slice(0, limit)
      .map(([orderId, r]) => ({ orderId, eventType: r.eventType }));
  }
  async markOpened(orderId: string, nowMs: number): Promise<boolean> {
    if (!PAIR_UUID.test(orderId)) return false;
    if (!isEpochMs(nowMs)) throw new RangeError(`nowMs는 epoch ms 정수다: ${String(nowMs)}`);
    if (this.failMarkOpened > 0) {
      this.failMarkOpened -= 1;
      throw Object.assign(new Error('connection terminated unexpectedly'), { code: '57P01' });
    }
    const r = this.rows.get(orderId);
    if (!r || r.openedAtMs !== undefined) return false;
    r.openedAtMs = nowMs;
    return true;
  }
}

const fx = new ResultFakes();
let outbox: MemoryChargedClosedCases;
const apply = () =>
  new ApplyPaymentResult({ reads: fx.reads, writes: fx.writes, sessions: fx.sessions, saga: fx.saga, log: fx.log, clock: fakeClock({ now: APPLY_NOW }), chargedClosedCases: outbox });

beforeEach(() => {
  fx.reset();
  outbox = new MemoryChargedClosedCases();
});

describe('PRF-175 결제 결과 반영이 닫힌 주문 과금 후보를 남긴다', () => {
  test('P-T39 ② PRF-175 ① FAILED 주문에 APPROVED가 오면 보류 표지를 그대로 던지고, 같은 주문의 후보를 한 행만 남긴다(다시 해도 한 행)', async () => {
    fx.order = resultOrder({ status: 'FAILED' });
    await expect(apply().execute(paymentEvent())).rejects.toMatchObject({ name: 'PaymentResultHeld', reason: 'CHARGED_ON_CLOSED_ORDER', orderId: ORDER_ID });
    await expect(apply().execute(paymentEvent())).rejects.toBeInstanceOf(PaymentResultHeld);
    expect([...outbox.rows.entries()]).toEqual([[ORDER_ID, { eventType: 'APPROVED', detectedAtMs: APPLY_NOW }]]);
  });

  test('P-T39 ② PRF-175 ① COMPENSATED 주문에 AWAITING_DEPOSIT도 후보이고 category는 사건 종류다', async () => {
    fx.order = resultOrder({ status: 'COMPENSATED' });
    await expect(apply().execute(paymentEvent({ type: 'AWAITING_DEPOSIT' }))).rejects.toMatchObject({ reason: 'CHARGED_ON_CLOSED_ORDER' });
    expect(await outbox.pending(10)).toEqual([{ orderId: ORDER_ID, eventType: 'AWAITING_DEPOSIT' }]);
  });

  test('P-T39 ② PRF-175 ② 다른 까닭의 보류(없는 주문 IMPOSSIBLE, 열린 주문의 금액 어긋남)는 후보를 남기지 않는다', async () => {
    fx.order = undefined;
    await expect(apply().execute(paymentEvent())).rejects.toMatchObject({ reason: 'IMPOSSIBLE' });
    fx.order = resultOrder({ status: 'RESERVED' });
    await expect(apply().execute(paymentEvent({ amount: 1 }))).rejects.toMatchObject({ reason: 'AMOUNT_MISMATCH' });
    expect(outbox.rows.size).toBe(0);
  });

  test('P-T39 ② PRF-175 ③ 후보 표 쓰기가 DB 연결 실패면 그 오류를 그대로 던져 소비자가 일시 실패로 다시 한다(보류로 넘어가지 않는다)', async () => {
    fx.order = resultOrder({ status: 'EXPIRED' });
    outbox.failMark = Object.assign(new Error('connection terminated unexpectedly'), { code: '57P01' });
    const err = await apply()
      .execute(paymentEvent())
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(err).toBe(outbox.failMark);
    expect(isTransientError(err)).toBe(true);
  });
});

/** 반영 한 번의 결과를 글 하나로(APPLIED:T9, SKIPPED:ALREADY_THERE, HELD:IMPOSSIBLE) */
const outcomeOf = (p: Promise<ApplyPaymentResultOutcome>): Promise<string> =>
  p.then(
    (r) => (r.status === 'APPLIED' ? `APPLIED:${r.transition}` : `SKIPPED:${r.reason}`),
    (e: unknown) => (e instanceof PaymentResultHeld ? `HELD:${e.reason}` : Promise.reject(e)),
  );

// 정본: docs/features/payment.md §2 '닫힌 주문에 과금'(FAILED·EXPIRED·COMPENSATED 주문에 APPROVED·AWAITING_DEPOSIT이 오면 보류하고 주문마다 후보를 한 번 남긴다),
// ADR-0400 결정 1(category = 보류된 과금 사건 종류)·'결과'(금액 대조보다 닫힌 주문 검사가 먼저다), transfer-refund §7.1 '닫힌 주문에 과금' 행.
describe('PRF-175 S-01 후보를 남기는 여섯 칸과 남기지 않는 조합', () => {
  const CELLS = (['FAILED', 'EXPIRED', 'COMPENSATED'] as const).flatMap((status) => (['APPROVED', 'AWAITING_DEPOSIT'] as const).map((type) => [status, type] as const));

  test.each(CELLS)('P-T39 ② PRF-175 S-01 닫힌 주문 %s에 과금 사건 %s: CHARGED_ON_CLOSED_ORDER로 보류하고 후보 한 행(category = 사건 종류)을 남기며 반영 쓰기는 0이다', async (status, type) => {
    fx.order = resultOrder({ status });
    await expect(apply().execute(paymentEvent({ type }))).rejects.toMatchObject({ name: 'PaymentResultHeld', reason: 'CHARGED_ON_CLOSED_ORDER', orderId: ORDER_ID });
    expect([...outbox.rows.entries()]).toEqual([[ORDER_ID, { eventType: type, detectedAtMs: APPLY_NOW }]]);
    expect(await outbox.pending(10)).toEqual([{ orderId: ORDER_ID, eventType: type }]);
    expect([fx.approved, fx.failed, fx.marked, fx.reversed]).toEqual([[], [], [], []]);
  });

  test('P-T39 ② PRF-175 S-01 접수한 결제 시도가 없고 금액도 다른 EXPIRED 주문에 늦은 승인도 닫힌 주문 과금 후보다(결제사·금액 대조보다 먼저 본다, ADR-0400 결과)', async () => {
    fx.order = resultOrder({ status: 'EXPIRED', acceptedPg: undefined });
    await expect(apply().execute(paymentEvent({ amount: 1, pg: 'PORTONE' }))).rejects.toMatchObject({ reason: 'CHARGED_ON_CLOSED_ORDER' });
    expect(await outbox.pending(10)).toEqual([{ orderId: ORDER_ID, eventType: 'APPROVED' }]);
  });

  test('P-T39 ② PRF-175 S-01 순번 경계: 닫힌 주문이 이미 반영한 순번(2)의 승인은 다시 온 사건이라 후보가 없고, 다음 순번(3)부터 후보다', async () => {
    fx.order = resultOrder({ status: 'FAILED' });
    expect(await outcomeOf(apply().execute(paymentEvent({ eventSeq: 2 })))).toBe('SKIPPED:DUPLICATE');
    expect(outbox.rows.size).toBe(0);
    expect(await outcomeOf(apply().execute(paymentEvent({ eventSeq: 3 })))).toBe('HELD:CHARGED_ON_CLOSED_ORDER');
    expect([...outbox.rows.keys()]).toEqual([ORDER_ID]);
  });

  // 결과 칸은 payment §2 '사건 종류 × 지금 상태 → 전이'·'있을 수 없는 조합과 대조'의 판정이다. 어느 줄도 후보를 남기지 않는다
  const NOT_CANDIDATES: readonly (readonly [string, Parameters<typeof resultOrder>[0], Parameters<typeof paymentEvent>[0], string])[] = [
    ['열린 RESERVED 주문의 정상 승인', { status: 'RESERVED' }, { type: 'APPROVED' }, 'APPLIED:T9'],
    ['열린 UNKNOWN 주문의 정상 승인', { status: 'UNKNOWN' }, { type: 'APPROVED' }, 'APPLIED:T13'],
    ['열린 입금 대기 주문의 정상 승인', { status: 'AWAITING_DEPOSIT' }, { type: 'APPROVED' }, 'APPLIED:T16'],
    ['열린 RESERVED 주문의 입금 대기', { status: 'RESERVED' }, { type: 'AWAITING_DEPOSIT' }, 'APPLIED:T10'],
    ['열린 UNKNOWN 주문의 입금 대기', { status: 'UNKNOWN' }, { type: 'AWAITING_DEPOSIT' }, 'APPLIED:T14'],
    ['닫힌 FAILED 주문에 실패(과금 아님)', { status: 'FAILED' }, { type: 'FAILED', result: 'DECLINED', failureCategory: 'CARD_DECLINED' }, 'SKIPPED:ALREADY_THERE'],
    ['닫힌 EXPIRED 주문에 실패(과금 아님)', { status: 'EXPIRED' }, { type: 'FAILED', result: 'DECLINED', failureCategory: 'CARD_DECLINED' }, 'HELD:IMPOSSIBLE'],
    ['닫힌 COMPENSATED 주문에 결과 모름(과금 아님)', { status: 'COMPENSATED' }, { type: 'UNKNOWN' }, 'HELD:IMPOSSIBLE'],
    ['닫힌 FAILED 주문에 전액 취소(과금 아님)', { status: 'FAILED' }, { type: 'CANCELED' }, 'SKIPPED:ALREADY_THERE'],
    ['닫힌 COMPENSATED 주문에 전액 취소(과금 아님)', { status: 'COMPENSATED' }, { type: 'CANCELED' }, 'HELD:NOT_YET_SUPPORTED'],
    ['닫힌 COMPENSATED 주문에 부분 취소(과금 아님)', { status: 'COMPENSATED' }, { type: 'PARTIAL_CANCELED' }, 'HELD:NOT_YET_SUPPORTED'],
    ['닫힌 EXPIRED 주문에 입금 되돌림(과금 아님)', { status: 'EXPIRED' }, { type: 'DEPOSIT_REVERSED' }, 'HELD:DEPOSIT_REVERSED_NOT_CONFIRMED'],
    ['닫힌 FAILED 주문에 해소 기록(과금 아님)', { status: 'FAILED' }, { type: 'RESOLVED' }, 'SKIPPED:RECORD_ONLY'],
    ['열린 주문의 결제사 다름(다른 보류 까닭)', { status: 'RESERVED' }, { pg: 'PORTONE' }, 'HELD:PG_MISMATCH'],
    ['열린 주문의 금액 다름(다른 보류 까닭)', { status: 'RESERVED' }, { amount: 1 }, 'HELD:AMOUNT_MISMATCH'],
    ['발권 중인 주문의 입금 되돌림(다른 보류 까닭)', { status: 'APPROVED' }, { type: 'DEPOSIT_REVERSED' }, 'HELD:DEPOSIT_REVERSED_NOT_CONFIRMED'],
    ['CONFIRMED 주문의 새 승인(닫힌 주문이 아니다)', { status: 'CONFIRMED' }, { type: 'APPROVED' }, 'HELD:IMPOSSIBLE'],
  ];

  test.each(NOT_CANDIDATES)('P-T39 ② PRF-175 S-01 %s: 후보 0', async (_name, order, event, expected) => {
    fx.order = resultOrder(order);
    expect(await outcomeOf(apply().execute(paymentEvent(event)))).toBe(expected);
    expect(outbox.rows.size).toBe(0);
  });

  test('P-T39 ② PRF-175 S-01 판매 행 수가 어긋난 승인(SOLD_MISMATCH, 다른 SEV1 보류)도 후보 0이다', async () => {
    fx.order = resultOrder({ status: 'RESERVED' });
    fx.outcome = { status: 'SOLD_MISMATCH' };
    expect(await outcomeOf(apply().execute(paymentEvent()))).toBe('HELD:SOLD_MISMATCH');
    expect(outbox.rows.size).toBe(0);
  });
});

class Notice {
  readonly calls: { orderId: string; eventType: string; nowMs: number }[] = [];
  failures = 0;
  async openChargedClosed(q: { orderId: string; eventType: ChargedClosedCaseTarget['eventType']; nowMs: number }): Promise<void> {
    this.calls.push({ ...q });
    if (this.failures > 0) {
      this.failures -= 1;
      throw new Error('ops-svc down');
    }
  }
}

const NOW = Date.parse('2026-12-03T10:00:00+09:00');

describe('PRF-175 CHARGED_ON_CLOSED_ORDER 건 열기', () => {
  const opener = (notice: Notice, signals: string[], errors: string[], batch?: number) =>
    new ChargedClosedOrderCases({
      outbox,
      notice,
      clock: fakeClock({ now: NOW }),
      failures: { inc: (kind) => signals.push(kind) },
      log: { runError: (e) => errors.push(`${e.what}:${e.orderId ?? ''}`) },
      ...(batch !== undefined ? { batch } : {}),
    });

  test('P-T39 ② PRF-175 ④ 열지 않은 후보를 ops에 한 번 열고 연 시각을 적어, 다음 틱에는 부르지 않는다', async () => {
    await outbox.mark({ orderId: ORDER_ID, eventType: 'APPROVED', nowMs: NOW - 1 });
    const notice = new Notice();
    const o = opener(notice, [], []);
    expect(await o.openPending()).toEqual({ opened: 1, failed: 0 });
    expect(notice.calls).toEqual([{ orderId: ORDER_ID, eventType: 'APPROVED', nowMs: NOW }]);
    expect(outbox.rows.get(ORDER_ID)!.openedAtMs).toBe(NOW);
    expect(await o.openPending()).toEqual({ opened: 0, failed: 0 });
    expect(notice.calls).toHaveLength(1);
    expect(CHARGED_CLOSED_CASE_BATCH).toBe(100);
  });

  test('P-T39 ② PRF-175 ④ ops가 받지 못하면 연 시각을 적지 않고 지표 kind CHARGED_ON_CLOSED_ORDER를 올리며, 다음 틱에 다시 연다. 한도까지만 연다', async () => {
    const other = randomUUID();
    await outbox.mark({ orderId: ORDER_ID, eventType: 'APPROVED', nowMs: NOW - 2 });
    await outbox.mark({ orderId: other, eventType: 'AWAITING_DEPOSIT', nowMs: NOW - 1 });
    const notice = new Notice();
    notice.failures = 1;
    const signals: string[] = [];
    const errors: string[] = [];
    const o = opener(notice, signals, errors, 1);
    expect(await o.openPending()).toEqual({ opened: 0, failed: 1 });
    expect(signals).toEqual(['CHARGED_ON_CLOSED_ORDER']);
    expect(errors).toEqual([`charged-closed-cases:${ORDER_ID}`]);
    expect(outbox.rows.get(ORDER_ID)!.openedAtMs).toBeUndefined();
    expect(await o.openPending()).toEqual({ opened: 1, failed: 0 });
    expect(notice.calls.map((c) => c.orderId)).toEqual([ORDER_ID, ORDER_ID]);
    expect(await o.openPending()).toEqual({ opened: 1, failed: 0 });
    expect(notice.calls.map((c) => c.orderId)).toEqual([ORDER_ID, ORDER_ID, other]);
  });

  test('P-T39 ② PRF-175 ⑤ 발권 실행기 틱 끝이 후보 열기를 부른다(앞 걸음이 던져도 부른다)', async () => {
    await outbox.mark({ orderId: ORDER_ID, eventType: 'APPROVED', nowMs: NOW - 1 });
    const notice = new Notice();
    const jobs = {
      markDelayed: async () => {
        throw new Error('db down');
      },
      markOverdue: async () => [],
      gauges: async () => ({ pending: 0, stopped: 0, oldestAgeSeconds: 0 }),
      claimDue: async () => [] as TicketIssueJob[],
    } satisfies Pick<TicketIssueJobs, 'markDelayed' | 'markOverdue' | 'gauges' | 'claimDue'>;
    const runner = new TicketIssueRunner({
      // type-escape: 틱 끝 후보 열기가 불리는지만 보는 시험이라 실행기가 이 틱에 쓰는 네 칸(markDelayed·markOverdue·gauges·claimDue)만 둔다.
      // 위 satisfies가 네 칸의 모양을 묶고, 그 밖의 칸을 부르면 undefined 호출로 시험이 깨진다(시험 리뷰 TR-08) PRF-175
      jobs: jobs as Pick<TicketIssueJobs, 'markDelayed' | 'markOverdue' | 'gauges' | 'claimDue'> as TicketIssueJobs,
      issuer: { issue: async () => [] },
      log: { stopped: () => undefined, overdue: () => undefined, staleAnswer: () => undefined, runError: () => undefined },
      signals: { jobs: () => undefined, attempt: () => undefined, delayed: () => undefined, overdue: () => undefined },
      clock: fakeClock({ now: NOW }),
      chargedClosedCases: opener(notice, [], []),
    });
    await runner.tick();
    expect(notice.calls).toEqual([{ orderId: ORDER_ID, eventType: 'APPROVED', nowMs: NOW }]);
  });

  // PRF-175 S-02: ADR-0400 결정 3('2xx·accepted: true를 받은 행만 연 시각을 적고, 실패하면 지표를 올린 뒤 다음 틱에 다시 보낸다', 한 틱 100건 [가정])
  test('P-T39 ② PRF-175 S-02 앞 행이 실패해도 같은 틱의 다음 행을 열고, 연 시각은 받은 행에만 적는다', async () => {
    const second = randomUUID();
    await outbox.mark({ orderId: ORDER_ID, eventType: 'APPROVED', nowMs: NOW - 2 });
    await outbox.mark({ orderId: second, eventType: 'AWAITING_DEPOSIT', nowMs: NOW - 1 });
    const notice = new Notice();
    notice.failures = 1;
    const signals: string[] = [];
    expect(await opener(notice, signals, []).openPending()).toEqual({ opened: 1, failed: 1 });
    expect(notice.calls.map((c) => [c.orderId, c.eventType])).toEqual([
      [ORDER_ID, 'APPROVED'],
      [second, 'AWAITING_DEPOSIT'],
    ]);
    expect([outbox.rows.get(ORDER_ID)!.openedAtMs, outbox.rows.get(second)!.openedAtMs]).toEqual([undefined, NOW]);
    expect(signals).toEqual(['CHARGED_ON_CLOSED_ORDER']);
  });

  test('P-T39 ② PRF-175 S-02 후보 읽기가 DB 오류면 ops를 부르지 않고 던지지 않으며(발권 틱이 이어진다) 오류 한 줄만 남긴다', async () => {
    await outbox.mark({ orderId: ORDER_ID, eventType: 'APPROVED', nowMs: NOW - 1 });
    outbox.failPending = Object.assign(new Error('connection terminated unexpectedly'), { code: '57P01' });
    const notice = new Notice();
    const errors: string[] = [];
    await expect(opener(notice, [], errors).openPending()).resolves.toEqual({ opened: 0, failed: 0 });
    expect(notice.calls).toEqual([]);
    expect(errors).toEqual(['charged-closed-cases:']);
    // DB가 돌아오면 다음 틱에 같은 후보를 연다
    outbox.failPending = undefined;
    expect(await opener(notice, [], errors).openPending()).toEqual({ opened: 1, failed: 0 });
    expect(notice.calls.map((c) => c.orderId)).toEqual([ORDER_ID]);
  });

  // 시험 리뷰 TR-06: 이 경우(ops는 2xx로 받음)에 열기 실패 지표를 올릴지는 정본(payment §2 '2xx를 주지 못한 수')과 구현이 갈려 단언하지 않는다
  test('P-T39 ② PRF-175 S-02 ops가 받았는데 연 시각 쓰기가 실패하면 연 것으로 세지 않고, 다음 틱에 같은 주문을 다시 보낸다(고정 eventKey라 ops가 한 건으로 모은다)', async () => {
    await outbox.mark({ orderId: ORDER_ID, eventType: 'APPROVED', nowMs: NOW - 1 });
    outbox.failMarkOpened = 1;
    const notice = new Notice();
    const errors: string[] = [];
    expect(await opener(notice, [], errors).openPending()).toEqual({ opened: 0, failed: 1 });
    expect(outbox.rows.get(ORDER_ID)!.openedAtMs).toBeUndefined();
    expect(outbox.failMarkOpened).toBe(0);
    expect(errors).toEqual([`charged-closed-cases:${ORDER_ID}`]);
    expect(await opener(notice, [], errors).openPending()).toEqual({ opened: 1, failed: 0 });
    expect(notice.calls.map((c) => c.orderId)).toEqual([ORDER_ID, ORDER_ID]);
    expect(outbox.rows.get(ORDER_ID)!.openedAtMs).toBe(NOW);
  });

  test('P-T39 ② PRF-175 S-02 한 틱은 100건까지다: 후보 101건이면 첫 틱 100번·다음 틱 1번을 부르고, 모든 주문을 한 번씩 연다', async () => {
    const ids = Array.from({ length: 101 }, () => randomUUID());
    for (const [i, id] of ids.entries()) await outbox.mark({ orderId: id, eventType: 'APPROVED', nowMs: NOW - 1_000 + i });
    const notice = new Notice();
    // 한도를 넘기지 않고 기본값(정본 100건)을 쓴다
    const o = new ChargedClosedOrderCases({ outbox, notice, clock: fakeClock({ now: NOW }) });
    expect(await o.openPending()).toEqual({ opened: 100, failed: 0 });
    expect(notice.calls).toHaveLength(100);
    expect(await o.openPending()).toEqual({ opened: 1, failed: 0 });
    expect(notice.calls).toHaveLength(101);
    expect(await o.openPending()).toEqual({ opened: 0, failed: 0 });
    expect(new Set(notice.calls.map((c) => c.orderId))).toEqual(new Set(ids));
  });

  test('P-T39 ② PRF-175 S-02 실제 지표 purchase_cs_case_open_failures_total{kind="CHARGED_ON_CLOSED_ORDER"}가 열기 실패 한 번에 1 오른다', async () => {
    const metrics = new PlatformMetrics('purchase-svc');
    const failures = new PromCsCaseSignals().register(metrics.registry);
    const metric = async (): Promise<number> => {
      const line = (await metrics.registry.metrics()).split('\n').find((l) => l.startsWith('purchase_cs_case_open_failures_total{kind="CHARGED_ON_CLOSED_ORDER"}'));
      return Number(line?.split(' ').at(-1) ?? Number.NaN);
    };
    await outbox.mark({ orderId: ORDER_ID, eventType: 'APPROVED', nowMs: NOW - 1 });
    const notice = new Notice();
    notice.failures = 1;
    const o = new ChargedClosedOrderCases({ outbox, notice, clock: fakeClock({ now: NOW }), failures });
    expect(await metric()).toBe(0);
    expect(await o.openPending()).toEqual({ opened: 0, failed: 1 });
    expect(await metric()).toBe(1);
    expect(await o.openPending()).toEqual({ opened: 1, failed: 0 });
    expect(await metric()).toBe(1);
  });
});

describe('PRF-175 CHARGED_ON_CLOSED_ORDER HTTP 본문', () => {
  const client = (status: number, body: unknown) => {
    const seen: { path?: string; headers?: Record<string, string>; body?: string; timeoutCapMs?: number }[] = [];
    return {
      seen,
      request: async (q: Parameters<ExternalHttpClient['request']>[0]) => {
        seen.push({ path: q.path, ...(q.headers !== undefined ? { headers: q.headers } : {}), ...(typeof q.body === 'string' ? { body: q.body } : {}), ...(q.timeoutCapMs !== undefined ? { timeoutCapMs: q.timeoutCapMs } : {}) });
        return new Response(JSON.stringify(body), { status });
      },
    };
  };

  test('P-T39 ② PRF-175 ② kind CHARGED_ON_CLOSED_ORDER·sourceId 주문 ID·category 사건 종류·고정 eventKey만 보내고 좌석·계정·금액을 싣지 않는다', async () => {
    const c = client(202, { accepted: true, caseId: randomUUID() });
    await new HttpChargedClosedOrderNotice(c, 'internal-token').openChargedClosed({ orderId: ORDER_ID, eventType: 'AWAITING_DEPOSIT', nowMs: NOW });
    expect(c.seen).toHaveLength(1);
    expect(c.seen[0]).toMatchObject({ path: '/internal/v1/cs-cases', timeoutCapMs: 5_000, headers: { 'content-type': 'application/json', 'x-peaket-internal-token': 'internal-token' } });
    expect(JSON.parse(c.seen[0]!.body!)).toEqual({
      eventKey: chargedClosedOrderEventKey(ORDER_ID),
      kind: 'CHARGED_ON_CLOSED_ORDER',
      sourceId: ORDER_ID,
      category: 'AWAITING_DEPOSIT',
      createdAt: new Date(NOW).toISOString(),
    });
  });

  test('P-T39 ② PRF-175 ② ops가 accepted: false나 5xx로 답하면 예외로 알린다(부른 쪽이 다시 연다)', async () => {
    await expect(new HttpChargedClosedOrderNotice(client(202, { accepted: false }), 't').openChargedClosed({ orderId: ORDER_ID, eventType: 'APPROVED', nowMs: NOW })).rejects.toBeInstanceOf(ChargedClosedCaseRejected);
    await expect(new HttpChargedClosedOrderNotice(client(503, {}), 't').openChargedClosed({ orderId: ORDER_ID, eventType: 'APPROVED', nowMs: NOW })).rejects.toMatchObject({ status: 503 });
  });

  test('P-T39 ② PRF-175 ② eventKey는 주문마다 고정 UUID이고 미발권 건의 키와 다르다', () => {
    const other = randomUUID();
    expect(chargedClosedOrderEventKey(ORDER_ID)).toMatch(UUID);
    expect(chargedClosedOrderEventKey(ORDER_ID)).toBe(chargedClosedOrderEventKey(ORDER_ID));
    expect(chargedClosedOrderEventKey(other)).not.toBe(chargedClosedOrderEventKey(ORDER_ID));
    expect(chargedClosedOrderEventKey(ORDER_ID)).not.toBe(ticketNotIssuedEventKey(ORDER_ID));
  });
});

// PRF-175 S-03: P-T75 꼴 짝. ops test/cs-charged-closed-case.test.ts가 같은 표의 본문을 실제 받는 층에 넣는다.
// 정본: ADR-0400 결정 1·3(본문 칸·고정 eventKey), transfer-refund §3.1 ⑥(2xx이고 accepted: true일 때만 연 것이다)
interface BodyCase {
  name: string;
  input: { orderId: string; eventType: ChargedClosedCaseTarget['eventType'] };
  body: Record<string, unknown>;
}
const BODIES = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/charged-closed-case-body.json', import.meta.url)), 'utf8')) as { nowMs: number; cases: BodyCase[] };

/** 받은 요청을 그대로 적고 정한 답(상태·본문 글)을 주는 ops 대역 */
function opsDouble(answer: { status: number; text: string }) {
  const sent: ExternalRequest[] = [];
  return { sent, client: { request: async (r: ExternalRequest) => (sent.push(r), new Response(answer.text, { status: answer.status })) } };
}

describe('PRF-175 S-03 닫힌 주문 과금 본문 짝 표', () => {
  test('P-T39 ② PRF-175 S-03 어댑터가 보내는 본문은 짝 표(charged-closed-case-body.json)와 정확히 같다(POST·경로·내부 토큰·5초 상한)', async () => {
    expect(BODIES.cases.map((c) => c.input.eventType)).toEqual(['APPROVED', 'AWAITING_DEPOSIT']);
    for (const c of BODIES.cases) {
      const ops = opsDouble({ status: 202, text: '{"accepted":true,"caseId":"0193a000-0000-7000-8000-0000000aaaac"}' });
      await expect(new HttpChargedClosedOrderNotice(ops.client, 'it-token').openChargedClosed({ ...c.input, nowMs: BODIES.nowMs }), c.name).resolves.toBeUndefined();
      expect(ops.sent, c.name).toHaveLength(1);
      expect(ops.sent[0], c.name).toMatchObject({ method: 'POST', path: '/internal/v1/cs-cases', timeoutCapMs: 5_000, headers: expect.objectContaining({ 'x-peaket-internal-token': 'it-token' }) });
      expect(JSON.parse(String(ops.sent[0]!.body)), c.name).toEqual(c.body);
    }
  });

  test.each([
    ['401 내부 토큰 거절', 401, '{"accepted":true}'],
    ['2xx인데 JSON 아님', 202, 'not-json'],
    ['2xx인데 accepted 칸 없음', 202, '{"caseId":"0193a000-0000-7000-8000-0000000aaaad"}'],
    ['2xx인데 accepted가 참 글자', 200, '{"accepted":"true"}'],
    ['2xx 빈 본문', 202, ''],
  ] as const)('P-T39 ② PRF-175 S-03 ops 답이 %s이면 ChargedClosedCaseRejected로 던진다(부른 쪽이 연 시각을 적지 않는다)', async (_name, status, text) => {
    const c = BODIES.cases[0]!;
    const err = await new HttpChargedClosedOrderNotice(opsDouble({ status, text }).client, 'it-token').openChargedClosed({ ...c.input, nowMs: BODIES.nowMs }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ChargedClosedCaseRejected);
    expect(err).toMatchObject({ status });
  });
});

// PRF-175-FIX FX-10(시험 담당 claude-wave-cs-test-prf175fix): 운영 짝(Drizzle, test-int/charged-closed-case.int.test.ts)과 같은 계약 시험표를 메모리 짝에 돌린다
chargedClosedCaseContract('메모리 짝', { store: () => new MemoryChargedClosedCases(), order: async () => randomUUID() });

// PRF-175-FIX FX-11(시험 담당 claude-wave-cs-test-prf175fix): ADR-0423 결정 6 — purchase_cs_case_open_failures_total{kind}는 그 틱에 연 시각을 적지 못해
// 다음 틱에 다시 보낼 행의 수다(ops 거절·연결 실패·연 시각 쓰기 실패). PRF-175 시험 리뷰 TR-06이 정본과 구현이 갈려 빼 둔 지표 단언을 되살린다(넘길 결함 11)
describe('PRF-175-FIX FX-11 연 시각 쓰기 실패와 열기 실패 지표', () => {
  test('P-T39 ② PRF-175-FIX FX-11 ops가 2xx로 받았는데 연 시각 쓰기가 실패하면 실제 지표 purchase_cs_case_open_failures_total{kind="CHARGED_ON_CLOSED_ORDER"}가 1 오르고, 다음 틱에 같은 주문을 다시 보내 열며 지표는 그대로다(ADR-0423 결정 6)', async () => {
    const metrics = new PlatformMetrics('purchase-svc');
    const failures = new PromCsCaseSignals().register(metrics.registry);
    const metric = async (): Promise<number> => {
      const line = (await metrics.registry.metrics()).split('\n').find((l) => l.startsWith('purchase_cs_case_open_failures_total{kind="CHARGED_ON_CLOSED_ORDER"}'));
      return Number(line?.split(' ').at(-1) ?? Number.NaN);
    };
    await outbox.mark({ orderId: ORDER_ID, eventType: 'APPROVED', nowMs: NOW - 1 });
    outbox.failMarkOpened = 1;
    const notice = new Notice();
    const o = new ChargedClosedOrderCases({ outbox, notice, clock: fakeClock({ now: NOW }), failures });
    expect(await metric()).toBe(0);
    expect(await o.openPending()).toEqual({ opened: 0, failed: 1 });
    expect(notice.calls).toEqual([{ orderId: ORDER_ID, eventType: 'APPROVED', nowMs: NOW }]);
    expect(outbox.rows.get(ORDER_ID)!.openedAtMs).toBeUndefined();
    expect(await metric()).toBe(1);
    expect(await o.openPending()).toEqual({ opened: 1, failed: 0 });
    expect(notice.calls.map((c) => c.orderId)).toEqual([ORDER_ID, ORDER_ID]);
    expect(outbox.rows.get(ORDER_ID)!.openedAtMs).toBe(NOW);
    expect(await metric()).toBe(1);
  });
});
