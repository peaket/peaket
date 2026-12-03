// PRF-175(BAT-012) 닫힌 주문에 과금(CHARGED_ON_CLOSED_ORDER) CS 건 생산자의 단위 시험.
// 정본: docs/features/payment.md §2 '닫힌 주문에 과금'(CS 처리함 건과 '시스템 잘못이 확인된 환불'로 닫는 길은 TICKET_NOT_ISSUED와 같은 꼴),
// ADR-0106 결정 3, ADR-0400(이 단계가 정한 [가정]: 대상 = 주문 ID, category = 과금 사건 종류, 고정 eventKey, 후보 표 0046).
// 결제 결과 반영(ApplyPaymentResult)은 진짜이고, 포트(읽기·쓰기·세션·Saga·로그)는 기존 결과 시험의 가짜(ResultFakes)를 쓴다.
// 후보 저장소는 ChargedClosedCaseOutbox를 implements한 메모리 가짜이고, 같은 약속을 test-int/charged-closed-case.int.test.ts가 Drizzle로 본다.
import { randomUUID } from 'node:crypto';
import { fakeClock, isTransientError, type ExternalHttpClient } from '@peaket/platform';
import { beforeEach, describe, expect, test } from 'vitest';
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
  type ChargedClosedCaseOutbox,
  type ChargedClosedCaseTarget,
  type TicketIssueJob,
  type TicketIssueJobs,
} from '../src/modules/booking/index.js';
import { APPLY_NOW, ORDER_ID, paymentEvent, ResultFakes, resultOrder } from './payment-result-cases.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 후보 표(charged_closed_order_case)의 메모리 짝: 주문 ID 기본 키, 같은 주문은 한 행, 연 시각은 한 번만 적는다 */
class MemoryChargedClosedCases implements ChargedClosedCaseOutbox {
  readonly rows = new Map<string, { eventType: ChargedClosedCaseTarget['eventType']; detectedAtMs: number; openedAtMs?: number }>();
  failMark: Error | undefined;
  async mark(q: { orderId: string; eventType: ChargedClosedCaseTarget['eventType']; nowMs: number }): Promise<boolean> {
    if (this.failMark) throw this.failMark;
    if (this.rows.has(q.orderId)) return false;
    this.rows.set(q.orderId, { eventType: q.eventType, detectedAtMs: q.nowMs });
    return true;
  }
  async pending(limit: number): Promise<readonly ChargedClosedCaseTarget[]> {
    return [...this.rows.entries()]
      .filter(([, r]) => r.openedAtMs === undefined)
      .sort((a, b) => a[1].detectedAtMs - b[1].detectedAtMs || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([orderId, r]) => ({ orderId, eventType: r.eventType }));
  }
  async markOpened(orderId: string, nowMs: number): Promise<boolean> {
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
