// P-T80 ⑧·⑫ 티켓 환불 재전송·원장 확인 도구의 purchase-svc 내부 HTTP 시험(FEAT-payment-ops-tools-2026-12-18, ADR-0477, docs/features/payment.md §4.1·§8, transfer-refund §3.1).
// 이 파일이 기대하는 새 공개 이름(구현 담당):
// - `MemoryRefundOpsStore`(modules/refund/index.ts): 공개 표 `orders`(Map<orderId,{orderId,status,ticketCount}>)·`cancellations`(Map<cancellationId,row>)·
//   `ops`(Map<approvalId, order_cancellation_refund_op 행>)·`approvalRefunds`(Map<approvalId,{approvalId,orderId,cancellationId,status}>)·
//   `outbox`(배열, 주문 사인 {type, orderId, refundAmount?})·`eventRefundItems`(Map<cancellationId,{cancellationId,status,nextAttemptAt?}>).
// - `RefundModuleDeps`의 `refundOpsStore` 결선(메모리 조립에서는 이 저장소로 내부 경로를 연다).
// - 내부 경로(내부 토큰 + x-peaket-caller: ops-svc): POST /internal/v1/refund-ops/cancellations/{cancellationId}/refund-checks|refund-resends|refund-confirmations.
//   checks 본문 {action, domain:'TICKET', targetId, orderId, cancellationId, attempt, amount}, resends 본문 {approvalId, orderId, cancellationId, attempt, amount},
//   confirmations 본문 {approvalId, requestedBy, approvedBy, orderId, amount, attempt}.
// 대역은 메모리 저장소·기존 RefundAfterEntry이고 payment/ticket 호출 fake는 0건을 확인한다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { Writable } from 'node:stream';
import { afterEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryPurchaseSessions } from '../src/modules/inventory/index.js';
import {
  MemoryRefundOpsStore,
  type CancellationOrders,
  type CancellationRecord,
  type CancellationWrites,
  type PaymentCancelOutcome,
  type PaymentCancellations,
  type RefundAfterEntry,
  RefundAfterEntry as RefundAfterEntryImpl,
  type TicketCancellations,
  WeekendBusinessCalendar,
} from '../src/modules/refund/index.js';

const NOW = Date.parse('2026-12-18T10:00:00+09:00');
const HOUR = 3_600_000;
const TOKEN = 'refund-ops-internal-token';
const ORDER_ID = '0195f3a0-0000-7000-8000-00000000b101';
const CANCELLATION = '0195f3a0-0000-7000-8000-00000000c101';
const SIBLING = '0195f3a0-0000-7000-8000-00000000c102';
const TICKET = '0195f3a0-0000-7000-8000-00000000d101';
const OPS_APPROVAL = '0195f3a0-0000-7000-8000-00000000e101';
const OPS_APPROVAL_2 = '0195f3a0-0000-7000-8000-00000000e102';
const ORIGINAL_APPROVAL = '0195f3a0-0000-7000-8000-00000000e103';
const REQUESTER = '0195f3a0-0000-7000-8000-00000000d201';
const APPROVER = '0195f3a0-0000-7000-8000-00000000d202';

interface TicketRow {
  cancellationId: string;
  orderId: string;
  ticketId: string;
  refundAmount: number;
  status: 'REQUESTED' | 'REFUND_PENDING' | 'REFUNDED' | 'VOIDED';
  refundAttempt: number;
  refundAttempts: number;
  refundFailedAt: number | null;
  refundFailedOpenedAt: number | null;
  refundAccountRequiredAt: number | null;
  entryRecordedAt: number | null;
  eventCancellationRequestId: string | null;
  nextRefundAt: number | null;
  refundLastError: string | null;
  approvalId: string | null;
  approvalKind: string | null;
}

interface Flow {
  svc: Awaited<ReturnType<typeof createService>>;
  store: MemoryRefundOpsStore & any;
  clock: ReturnType<typeof fakeClock>;
  paymentCalls: { cancellationId: string; orderId: string; amount: number; refundAttempt?: number; reason: string }[];
  ticketCalls: unknown[];
  internal: (url: string, body?: unknown, headers?: Record<string, string>) => Promise<Awaited<ReturnType<Awaited<ReturnType<typeof createService>>['http']['inject']>>>;
  close: () => Promise<void>;
}

let flow: Flow | undefined;
afterEach(async () => {
  await flow?.close();
  flow = undefined;
});

function seedTicket(store: MemoryRefundOpsStore & any, over: Partial<TicketRow> = {}): TicketRow {
  const row: TicketRow = {
    cancellationId: CANCELLATION,
    orderId: ORDER_ID,
    ticketId: TICKET,
    refundAmount: 8_000,
    status: 'REFUND_PENDING',
    refundAttempt: 0,
    refundAttempts: 2,
    refundFailedAt: NOW - HOUR,
    refundFailedOpenedAt: null,
    refundAccountRequiredAt: null,
    entryRecordedAt: null,
    eventCancellationRequestId: null,
    nextRefundAt: null,
    refundLastError: 'UNKNOWN',
    approvalId: null,
    approvalKind: null,
    ...over,
  };
  store.cancellations.set(row.cancellationId, row);
  if (!store.orders.has(row.orderId)) store.orders.set(row.orderId, { orderId: row.orderId, status: 'PARTIALLY_REFUNDED', ticketCount: 2 });
  return row;
}

const snapshot = (store: MemoryRefundOpsStore & any): string =>
  JSON.stringify({
    orders: [...store.orders.entries()],
    cancellations: [...store.cancellations.entries()],
    ops: [...store.ops.entries()],
    approvalRefunds: [...store.approvalRefunds.entries()],
    outbox: store.outbox,
    eventRefundItems: [...store.eventRefundItems.entries()],
  });

async function openFlow(): Promise<Flow> {
  const clock = fakeClock({ now: NOW });
  const store = new MemoryRefundOpsStore() as MemoryRefundOpsStore & any;
  const paymentCalls: Flow['paymentCalls'] = [];
  const ticketCalls: unknown[] = [];
  const orders: CancellationOrders = {
    findByTicket: async () => undefined,
    findCancellation: async (id) => store.cancellations.get(id) as CancellationRecord | undefined,
  };
  const writes: CancellationWrites = {
    create: async () => ({ status: 'CREATED' }),
    updateStatus: async () => true,
    scheduleRefundRetry: async () => true,
    markRefundFailed: async () => true,
    dueRefunds: async () => [],
  };
  const tickets: TicketCancellations = {
    cancel: async (q) => {
      ticketCalls.push(q);
      return 'REFUND_NOW';
    },
  };
  const payments: PaymentCancellations = {
    cancel: async (q) => {
      paymentCalls.push({ cancellationId: q.cancellationId, orderId: q.orderId, amount: q.amount, ...(q.refundAttempt === undefined ? {} : { refundAttempt: q.refundAttempt }), reason: q.reason });
      return 'CANCELLED';
    },
  };
  const sessions = new MemoryPurchaseSessions();
  const svc = await createService({
    name: 'purchase-svc-refund-ops',
    module: AppModule.register({
      memory: true,
      sessions,
      refund: { orders, writes, tickets, payments, calendar: new WeekendBusinessCalendar(), refundOpsStore: store } as never,
    }),
    purchaseSessions: sessions,
    env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: TOKEN },
    clock,
    logDestination: new Writable({ write: (_c, _e, cb) => cb() }),
  });
  const internal: Flow['internal'] = (url, body, headers = {}) =>
    svc.http.inject({
      method: 'POST',
      url,
      headers: { 'content-type': 'application/json', 'x-peaket-internal-token': TOKEN, 'x-peaket-caller': 'ops-svc', ...headers },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
  return { svc, store, clock, paymentCalls, ticketCalls, internal, close: () => svc.close() };
}

const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, any>;
const check = (f: Flow, cancellationId: string, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  f.internal(`/internal/v1/refund-ops/cancellations/${cancellationId}/refund-checks`, { action: 'REFUND_RESEND', domain: 'TICKET', targetId: cancellationId, orderId: ORDER_ID, cancellationId, attempt: 0, amount: 8_000, ...body }, headers);
const resend = (f: Flow, cancellationId: string, body: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  f.internal(`/internal/v1/refund-ops/cancellations/${cancellationId}/refund-resends`, { approvalId: OPS_APPROVAL, orderId: ORDER_ID, cancellationId, attempt: 0, amount: 8_000, ...body }, headers);
const confirm = (f: Flow, cancellationId: string, body: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  f.internal(`/internal/v1/refund-ops/cancellations/${cancellationId}/refund-confirmations`, { approvalId: OPS_APPROVAL, requestedBy: REQUESTER, approvedBy: APPROVER, orderId: ORDER_ID, amount: 8_000, attempt: 0, ...body }, headers);

describe('P-T80 ⑧ 티켓 환불 재전송은 같은 시도로 깨우고 기존 실행기가 같은 키로 보낸다', () => {
  test('P-T80 ⑧ 유효 행의 refund-resends는 op 행을 쓰고 실패 표시를 비우며 시도·마지막 오류를 유지하고 결제사를 부르지 않는다', async () => {
    const f = await openFlow();
    seedTicket(f.store, { refundAttempt: 1, refundAttempts: 2, refundLastError: 'UNKNOWN' });
    const verified = await check(f, CANCELLATION, { action: 'REFUND_RESEND', attempt: 1 });
    expect(verified.statusCode, verified.payload).toBe(200);
    expect(json(verified)).toMatchObject({ eligible: true, cancellationId: CANCELLATION, orderId: ORDER_ID, amount: 8_000, attempt: 1 });

    const res = await resend(f, CANCELLATION, { attempt: 1 });
    expect(res.statusCode, res.payload).toBe(200);
    expect(json(res)).toMatchObject({
      outcome: 'REARMED',
      kind: 'REFUND_RESEND',
      cancellationId: CANCELLATION,
      orderId: ORDER_ID,
      amount: 8_000,
      paymentAttempt: 1,
      refundAttempt: 1,
      requeuedAt: new Date(NOW).toISOString(),
    });
    expect(f.store.cancellations.get(CANCELLATION)).toMatchObject({
      status: 'REFUND_PENDING',
      refundFailedAt: null,
      refundFailedOpenedAt: null,
      refundAccountRequiredAt: null,
      refundAttempts: 0,
      nextRefundAt: NOW,
      refundAttempt: 1,
      refundLastError: 'UNKNOWN',
    });
    expect(f.store.ops.get(OPS_APPROVAL)).toMatchObject({
      approvalId: OPS_APPROVAL,
      kind: 'REFUND_RESEND',
      cancellationId: CANCELLATION,
      orderId: ORDER_ID,
      amount: 8_000,
      attempt: 1,
      result: { outcome: 'REARMED', kind: 'REFUND_RESEND', cancellationId: CANCELLATION, orderId: ORDER_ID, amount: 8_000 },
    });
    expect(f.paymentCalls).toEqual([]);
    expect(f.ticketCalls).toEqual([]);

    // 같은 승인 ID 두 번은 저장 결과 그대로(쓰기 0), 같은 승인 ID 다른 금액은 409
    const before = snapshot(f.store);
    const again = await resend(f, CANCELLATION, { attempt: 1 });
    expect(again.statusCode, again.payload).toBe(200);
    expect(json(again)).toEqual(json(res));
    expect(snapshot(f.store)).toBe(before);
    const reused = await resend(f, CANCELLATION, { attempt: 1, amount: 7_999 });
    expect(reused.statusCode).toBe(409);
    expect(snapshot(f.store)).toBe(before);
    const otherKind = await confirm(f, CANCELLATION, { attempt: 1 });
    expect(otherKind.statusCode).toBe(409);
    expect(snapshot(f.store)).toBe(before);
  });

  test('P-T80 ⑧ 이어 실제 RefundAfterEntry.run 틱이 그 행을 집어 같은 취소 ID·시도·금액으로 payment를 한 번 부르고 REFUNDED로 끝낸다', async () => {
    const f = await openFlow();
    seedTicket(f.store, { refundAttempt: 1, refundAttempts: 2 });
    expect((await resend(f, CANCELLATION, { attempt: 1 })).statusCode).toBe(200);
    expect(f.paymentCalls).toEqual([]);

    const writes: CancellationWrites = {
      create: async () => ({ status: 'CREATED' }),
      dueRefunds: async (nowMs, limit) =>
        [...f.store.cancellations.values()]
          .filter((r: TicketRow) => r.status === 'REFUND_PENDING' && r.refundFailedAt === null && r.refundAccountRequiredAt === null && r.entryRecordedAt === null && r.eventCancellationRequestId === null && r.nextRefundAt !== null && r.nextRefundAt <= nowMs)
          .slice(0, limit)
          .map((r: TicketRow) => ({ cancellationId: r.cancellationId, orderId: r.orderId, amount: r.refundAmount, reason: 'USER' as const, status: 'REFUND_PENDING' as const, attempts: r.refundAttempts, refundAttempt: r.refundAttempt, ticketId: r.ticketId })),
      updateStatus: async (q) => {
        const row = f.store.cancellations.get(q.cancellationId);
        if (row) row.status = q.status;
        return true;
      },
      scheduleRefundRetry: async () => true,
      markRefundFailed: async () => true,
      markRefundAccountRequired: async () => true,
    };
    const runner: RefundAfterEntry = new RefundAfterEntryImpl({
      writes,
      payments: { cancel: async (q) => { f.paymentCalls.push({ cancellationId: q.cancellationId, orderId: q.orderId, amount: q.amount, ...(q.refundAttempt === undefined ? {} : { refundAttempt: q.refundAttempt }), reason: q.reason }); return 'CANCELLED'; } },
      entries: { lookup: async () => new Map() },
      claims: { claimDue: async () => true, markEntryRecorded: async () => true },
      orders: { findCancellation: async (id) => f.store.cancellations.get(id) as CancellationRecord | undefined },
      nowMs: () => NOW,
    });
    const out = await runner.run();
    expect(out).toMatchObject({ refunded: 1, pending: 0, failed: 0 });
    expect(f.paymentCalls).toEqual([{ cancellationId: CANCELLATION, orderId: ORDER_ID, amount: 8_000, refundAttempt: 1, reason: 'USER' }]);
    expect(f.store.cancellations.get(CANCELLATION)?.status).toBe('REFUNDED');
    expect(f.ticketCalls).toEqual([]);
  });

  test.each<{ name: string; code?: string; row?: Partial<TicketRow>; body?: Record<string, unknown> }>([
    { name: '회차 취소 요청 행', code: 'EVENT_OWNED', row: { eventCancellationRequestId: '0195f3a0-0000-7000-8000-00000000f001' } },
    { name: '이상 표시(입장 기록) 행', code: 'ENTRY_RECORDED', row: { entryRecordedAt: NOW - HOUR } },
    { name: '계좌 대기 행', code: 'ACCOUNT_REQUIRED', row: { refundAccountRequiredAt: NOW - HOUR } },
    { name: '상태가 REFUND_PENDING이 아님', code: 'REFUND_STATE', row: { status: 'REFUNDED' } },
    { name: '실패 표시가 없음', code: 'REFUND_STATE', row: { refundFailedAt: null } },
    { name: '시도 번호 불일치', code: 'ATTEMPT_MISMATCH', row: { refundAttempt: 0 }, body: { attempt: 1 } },
    { name: '금액 불일치', code: 'AMOUNT_MISMATCH', body: { amount: 7_999 } },
    { name: '없는 취소 행', code: 'CANCELLATION_NOT_FOUND', row: { cancellationId: '0195f3a0-0000-7000-8000-00000000c999' } },
  ])('P-T80 ⑧ $name 이면 eligible:false/$code이고 resend는 409이며 쓰기·payment·ticket 호출이 0이다', async ({ code, row, body }) => {
    const f = await openFlow();
    const id = row?.cancellationId ?? CANCELLATION;
    if (!row || row.cancellationId === undefined || row.cancellationId === CANCELLATION) seedTicket(f.store, row ?? {});
    const before = snapshot(f.store);
    const checked = await check(f, id, { action: 'REFUND_RESEND', ...(body ?? {}) });
    expect(checked.statusCode, checked.payload).toBe(200);
    expect(json(checked).eligible).toBe(false);
    if (code) expect(json(checked).code).toBe(code);
    const res = await resend(f, id, body ?? {});
    expect(res.statusCode).toBe(409);
    expect(snapshot(f.store)).toBe(before);
    expect(f.paymentCalls).toEqual([]);
    expect(f.ticketCalls).toEqual([]);
  });

  test('[ASVS v5.0.0-8.3.1] P-T80 ⑧ 내부 토큰·호출자 머리가 틀리면 401/403이고 쓰기가 0이다', async () => {
    const f = await openFlow();
    seedTicket(f.store);
    const before = snapshot(f.store);
    const body = { approvalId: OPS_APPROVAL, orderId: ORDER_ID, cancellationId: CANCELLATION, attempt: 0, amount: 8_000 };
    const noToken = await f.svc.http.inject({ method: 'POST', url: `/internal/v1/refund-ops/cancellations/${CANCELLATION}/refund-resends`, headers: { 'content-type': 'application/json', 'x-peaket-caller': 'ops-svc' }, payload: JSON.stringify(body) });
    expect([401, 403]).toContain(noToken.statusCode);
    const wrongToken = await resend(f, CANCELLATION, {}, { 'x-peaket-internal-token': 'wrong' });
    expect([401, 403]).toContain(wrongToken.statusCode);
    const wrongCaller = await resend(f, CANCELLATION, {}, { 'x-peaket-caller': 'purchase-svc' });
    expect(wrongCaller.statusCode).toBe(403);
    const missingCaller = await resend(f, CANCELLATION, {}, { 'x-peaket-caller': '' });
    expect([401, 403]).toContain(missingCaller.statusCode);
    expect(snapshot(f.store)).toBe(before);
    expect(f.paymentCalls).toEqual([]);
    expect(f.ticketCalls).toEqual([]);
  });
});

describe('P-T80 ⑫ 티켓 원장 확인은 한 트랜잭션에서 행·주문·승인 환급·Outbox·이벤트 항목을 맞춘다', () => {
  const confirmationSeed = (f: Flow, over: Partial<TicketRow> = {}) => {
    seedTicket(f.store, { refundAttempt: 1, refundAttempts: 2, refundFailedAt: NOW - HOUR, approvalId: ORIGINAL_APPROVAL, approvalKind: 'SYSTEM_FAULT_REFUND', ...over });
    // 같은 주문의 다른 티켓이 이미 환급됐다(부분 환불 주문 → 전체 환불 T23)
    f.store.cancellations.set(SIBLING, {
      cancellationId: SIBLING,
      orderId: ORDER_ID,
      ticketId: '0195f3a0-0000-7000-8000-00000000d102',
      refundAmount: 7_000,
      status: 'REFUNDED',
      refundAttempt: 0,
      refundAttempts: 0,
      refundFailedAt: null,
      refundFailedOpenedAt: null,
      refundAccountRequiredAt: null,
      entryRecordedAt: null,
      eventCancellationRequestId: null,
      nextRefundAt: null,
      refundLastError: null,
      approvalId: ORIGINAL_APPROVAL,
      approvalKind: 'SYSTEM_FAULT_REFUND',
    });
    f.store.orders.set(ORDER_ID, { orderId: ORDER_ID, status: 'PARTIALLY_REFUNDED', ticketCount: 2 });
    f.store.approvalRefunds.set(ORIGINAL_APPROVAL, { approvalId: ORIGINAL_APPROVAL, orderId: ORDER_ID, cancellationId: CANCELLATION, status: 'REFUND_PENDING' });
    f.store.eventRefundItems.set(CANCELLATION, { cancellationId: CANCELLATION, status: 'ACCOUNT_PENDING', nextAttemptAt: NOW, failureCaseAt: NOW });
    f.store.eventRefundItems.set(SIBLING, { cancellationId: SIBLING, status: 'PENDING', nextAttemptAt: NOW });
  };

  test('P-T80 ⑫ 유효 행에 refund-confirmations 하면 op 행 REFUND_CONFIRM·REFUNDED·주문 T23·approval_refund·Outbox refundAmount·event_refund_item 규칙을 한 번에 쓰고 payment/ticket 호출이 0이다', async () => {
    const f = await openFlow();
    confirmationSeed(f);
    const checked = await check(f, CANCELLATION, { action: 'RECORD_PG_REFUND', attempt: 1 });
    expect(checked.statusCode, checked.payload).toBe(200);
    expect(json(checked)).toMatchObject({ eligible: true, cancellationId: CANCELLATION, orderId: ORDER_ID, amount: 8_000, attempt: 1 });

    const res = await confirm(f, CANCELLATION, { attempt: 1, requestedBy: REQUESTER, approvedBy: APPROVER });
    expect(res.statusCode, res.payload).toBe(200);
    expect(json(res)).toMatchObject({
      outcome: 'REFUNDED',
      kind: 'REFUND_CONFIRM',
      cancellationId: CANCELLATION,
      orderId: ORDER_ID,
      amount: 8_000,
      attempt: 1,
      orderStatus: 'REFUNDED',
    });
    expect(f.store.cancellations.get(CANCELLATION)).toMatchObject({
      status: 'REFUNDED',
      refundFailedAt: null,
      refundFailedOpenedAt: null,
      nextRefundAt: null,
    });
    expect(f.store.orders.get(ORDER_ID)).toMatchObject({ orderId: ORDER_ID, status: 'REFUNDED' });
    expect(f.store.approvalRefunds.get(ORIGINAL_APPROVAL)).toMatchObject({ status: 'REFUNDED' });
    expect(f.store.ops.get(OPS_APPROVAL)).toMatchObject({
      approvalId: OPS_APPROVAL,
      kind: 'REFUND_CONFIRM',
      cancellationId: CANCELLATION,
      orderId: ORDER_ID,
      amount: 8_000,
      attempt: 1,
      requestedBy: REQUESTER,
      approvedBy: APPROVER,
      result: { outcome: 'REFUNDED', kind: 'REFUND_CONFIRM', cancellationId: CANCELLATION, orderId: ORDER_ID, amount: 8_000 },
    });
    const refundedEvents = f.store.outbox.filter((e: any) => e.orderId === ORDER_ID && e.type === 'REFUNDED');
    expect(refundedEvents).toHaveLength(1);
    expect(refundedEvents[0]).toMatchObject({ type: 'REFUNDED', orderId: ORDER_ID, refundAmount: 8_000 });
    expect(f.store.outbox.filter((e: any) => e.type === 'REFUND_COMPLETED')).toEqual([{ type: 'REFUND_COMPLETED', orderId: ORDER_ID, refundAmount: 8_000 }]);
    expect(f.store.eventRefundItems.get(CANCELLATION)).toMatchObject({ status: 'REFUNDED', nextAttemptAt: null });
    // 다른 상태의 항목은 건드리지 않는다
    expect(f.store.eventRefundItems.get(SIBLING)).toMatchObject({ status: 'PENDING' });
    expect(f.paymentCalls).toEqual([]);
    expect(f.ticketCalls).toEqual([]);

    // 같은 승인 ID 두 번은 저장 결과 그대로, 쓰기 0
    const before = snapshot(f.store);
    const again = await confirm(f, CANCELLATION, { attempt: 1, requestedBy: REQUESTER, approvedBy: APPROVER });
    expect(again.statusCode, again.payload).toBe(200);
    expect(json(again)).toEqual(json(res));
    expect(snapshot(f.store)).toBe(before);

    // 다른 금액·다른 종류(kind)는 409, 저장 변화 0
    const differentAmount = await confirm(f, CANCELLATION, { attempt: 1, amount: 7_999 });
    expect(differentAmount.statusCode).toBe(409);
    expect(snapshot(f.store)).toBe(before);
    const resendSameApproval = await resend(f, CANCELLATION, { attempt: 1 });
    expect(resendSameApproval.statusCode).toBe(409);
    expect(snapshot(f.store)).toBe(before);
  });

  test('P-T80 ⑫ 이미 REFUNDED인 행에 같은 금액으로 하면 ALREADY_REFUNDED로 op 행만 남긴다', async () => {
    const f = await openFlow();
    confirmationSeed(f, { status: 'REFUNDED', refundFailedAt: null });
    const beforeOrders = JSON.stringify([...f.store.orders.entries()]);
    const beforeOutbox = JSON.stringify(f.store.outbox);
    const beforeEvents = JSON.stringify([...f.store.eventRefundItems.entries()]);
    const res = await confirm(f, CANCELLATION, { approvalId: OPS_APPROVAL_2, attempt: 1, amount: 8_000 });
    expect(res.statusCode, res.payload).toBe(200);
    expect(json(res)).toMatchObject({ outcome: 'ALREADY_REFUNDED' });
    expect(f.store.ops.get(OPS_APPROVAL_2)).toMatchObject({ kind: 'REFUND_CONFIRM', cancellationId: CANCELLATION, orderId: ORDER_ID, amount: 8_000 });
    expect(JSON.stringify([...f.store.orders.entries()])).toBe(beforeOrders);
    expect(JSON.stringify(f.store.outbox)).toBe(beforeOutbox);
    expect(JSON.stringify([...f.store.eventRefundItems.entries()])).toBe(beforeEvents);
    expect(f.paymentCalls).toEqual([]);
  });

  test('P-T80 ⑫ 부분 취소가 남는 주문은 PARTIALLY_REFUNDED(T25)로 두고 CONFIRMED 단일 티켓은 REFUNDED(T24)로 끝낸다', async () => {
    const partial = await openFlow();
    seedTicket(partial.store, { refundAmount: 8_000, refundAttempt: 1, refundFailedAt: NOW - HOUR });
    partial.store.orders.set(ORDER_ID, { orderId: ORDER_ID, status: 'PARTIALLY_REFUNDED', ticketCount: 3 });
    const resPartial = await confirm(partial, CANCELLATION, { approvalId: OPS_APPROVAL, attempt: 1, amount: 8_000 });
    expect(resPartial.statusCode, resPartial.payload).toBe(200);
    expect(json(resPartial).orderStatus).toBe('PARTIALLY_REFUNDED');
    expect(partial.store.orders.get(ORDER_ID)).toMatchObject({ status: 'PARTIALLY_REFUNDED' });
    expect(partial.store.outbox.some((e: any) => e.orderId === ORDER_ID && e.type === 'PARTIALLY_REFUNDED')).toBe(true);
    // 주문이 끝나지 않아도 돌려준 금액은 남는다(ADR-0670)
    expect(partial.store.outbox.filter((e: any) => e.type === 'REFUND_COMPLETED')).toEqual([{ type: 'REFUND_COMPLETED', orderId: ORDER_ID, refundAmount: 8_000 }]);
    await partial.close();

    const single = await openFlow();
    seedTicket(single.store, { refundAmount: 8_000, refundAttempt: 1, refundFailedAt: NOW - HOUR });
    single.store.orders.set(ORDER_ID, { orderId: ORDER_ID, status: 'CONFIRMED', ticketCount: 1 });
    const resSingle = await confirm(single, CANCELLATION, { approvalId: OPS_APPROVAL, attempt: 1, amount: 8_000 });
    expect(resSingle.statusCode, resSingle.payload).toBe(200);
    expect(json(resSingle).orderStatus).toBe('REFUNDED');
    expect(single.store.orders.get(ORDER_ID)).toMatchObject({ status: 'REFUNDED' });
    expect(single.store.outbox.find((e: any) => e.orderId === ORDER_ID && e.type === 'REFUNDED')).toMatchObject({ type: 'REFUNDED', orderId: ORDER_ID, refundAmount: 8_000 });
    flow = single;
  });

  test('P-T80 ⑫ 닫힌 시도처럼 현재 refund_attempt와 다른 0~3 시도 번호도 원장 확인은 받고 기록한다', async () => {
    const f = await openFlow();
    confirmationSeed(f, { refundAttempt: 1 });
    const checked = await check(f, CANCELLATION, { action: 'RECORD_PG_REFUND', attempt: 0 });
    expect(checked.statusCode, checked.payload).toBe(200);
    expect(json(checked)).toMatchObject({ eligible: true, attempt: 0 });
    const res = await confirm(f, CANCELLATION, { approvalId: OPS_APPROVAL_2, attempt: 0 });
    expect(res.statusCode, res.payload).toBe(200);
    expect(json(res)).toMatchObject({ outcome: 'REFUNDED', attempt: 0 });
    expect(f.store.ops.get(OPS_APPROVAL_2)).toMatchObject({ attempt: 0, result: { outcome: 'REFUNDED', attempt: 0 } });
  });

  test('P-T80 ⑫ UUID가 아닌 경로 cancellationId로 refund-confirmations를 부르면 400 invalid-body이고 쓰기가 0이다', async () => {
    const f = await openFlow();
    confirmationSeed(f);
    const before = snapshot(f.store);
    const res = await f.internal('/internal/v1/refund-ops/cancellations/not-a-uuid/refund-confirmations', {
      approvalId: OPS_APPROVAL,
      requestedBy: REQUESTER,
      approvedBy: APPROVER,
      orderId: ORDER_ID,
      amount: 8_000,
      attempt: 1,
    });
    expect(res.statusCode, res.payload).toBe(400);
    expect(json(res).type).toContain('invalid-body');
    expect(snapshot(f.store)).toBe(before);
    expect(f.paymentCalls).toEqual([]);
    expect(f.ticketCalls).toEqual([]);
  });

  test.each<{ name: string; code?: string; row?: Partial<TicketRow>; body?: Record<string, unknown> }>([
    { name: '회차 취소 요청 행', code: 'EVENT_OWNED', row: { eventCancellationRequestId: '0195f3a0-0000-7000-8000-00000000f001' } },
    { name: '이상 표시 행', code: 'ENTRY_RECORDED', row: { entryRecordedAt: NOW - HOUR } },
    { name: '계좌 대기 행', code: 'ACCOUNT_REQUIRED', row: { refundAccountRequiredAt: NOW - HOUR } },
    { name: '상태가 REFUND_PENDING이 아님', code: 'REFUND_STATE', row: { status: 'REQUESTED' } },
    { name: '실패 표시 없음', code: 'REFUND_STATE', row: { refundFailedAt: null } },
    { name: '금액 불일치', code: 'AMOUNT_MISMATCH', body: { amount: 7_999 } },
    { name: '없는 취소 행', code: 'CANCELLATION_NOT_FOUND', row: { cancellationId: '0195f3a0-0000-7000-8000-00000000c999' } },
  ])('P-T80 ⑫ $name 이면 eligible:false/$code이고 confirmation은 409이며 쓰기가 0이다', async ({ code, row, body }) => {
    const f = await openFlow();
    const id = row?.cancellationId ?? CANCELLATION;
    if (!row || row.cancellationId === undefined || row.cancellationId === CANCELLATION) seedTicket(f.store, row ?? {});
    const before = snapshot(f.store);
    const checked = await check(f, id, { action: 'RECORD_PG_REFUND', ...(body ?? {}) });
    expect(checked.statusCode, checked.payload).toBe(200);
    expect(json(checked).eligible).toBe(false);
    if (code) expect(json(checked).code).toBe(code);
    const res = await confirm(f, id, body ?? {});
    expect(res.statusCode).toBe(409);
    expect(snapshot(f.store)).toBe(before);
    expect(f.paymentCalls).toEqual([]);
    expect(f.ticketCalls).toEqual([]);
  });
});
