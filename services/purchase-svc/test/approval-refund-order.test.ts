// R-T54 단위: 승인 환불의 실행 차례와 취소 ID(FIX-refund-retry-2026-12-16, 시험 담당 refund-1216-test).
// 정본: docs/features/transfer-refund.md §7.2 '실행의 돈 차례', ADR-0473 결정 1·2·4·5·6, 계획 docs/review/plans/FIX-refund-retry-2026-12-16.md §5.
// 대역은 저장소·ticket-svc·payment-svc 포트뿐이고, 실제 저장소·결제사와 이은 시험은 test-int/approval-refund-payment.int.test.ts다.
// 호출 차례를 단언하는 까닭: '행을 적은 뒤에 돈을 보낸다'와 '취소 행을 금액보다 먼저 읽는다'가 이 유스케이스의 약속 자체다(ADR-0473 결정 1·4).
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  type ApprovalRefundInput,
  ApprovalRefunds,
  type CancellationOrders,
  type CancellationOrderView,
  type CancellationRecord,
  type CancellationWrites,
  type PaymentCancellations,
  type PaymentCancelOutcome,
  type TicketCancellations,
} from '../src/modules/refund/index.js';

const NOW = Date.parse('2026-12-16T10:00:00+09:00');
const MINUTE = 60_000;
const DAY = 86_400_000;
const PAYER = '0b7c3a52-61a4-4c1e-9f0e-3d5a7c9e1b24';

/** 계획 §5.1의 포트 모양(정본). 구현이 이 모양과 다르면 아래 조립이 타입 검사에서 걸린다 */
interface BeginApproval {
  readonly approvalId: string;
  readonly kind: string;
  readonly reason: string;
  readonly status: 'REFUND_PENDING' | 'REQUESTED';
  readonly nowMs: number;
  readonly actor: string;
  readonly refundDueAtMs?: number;
  readonly nextRefundAtMs?: number;
  readonly rows: readonly { readonly cancellationId: string; readonly orderId: string; readonly ticketId: string; readonly refundAmount: number }[];
  readonly seen: readonly { readonly orderId: string; readonly orderStatus: string; readonly activeRows: number; readonly activeRefundSum: number }[];
}
interface ResumeForApproval {
  readonly approvalId: string;
  readonly kind: string;
  readonly nowMs: number;
  readonly nextRefundAtMs: number;
  readonly cancellations: readonly { readonly cancellationId: string; readonly orderId: string; readonly refundAmount: number }[];
}
type WriteAnswer<S extends string> = { readonly status: S } | { readonly status: 'REPLAYED'; readonly rows: readonly CancellationRecord[] } | { readonly status: 'CHANGED' };

const line = (o: Partial<CancellationOrderView> & { orderId: string; ticketPrice: number }): CancellationOrderView => ({
  eventId: randomUUID(),
  ticketId: randomUUID(),
  seatId: randomUUID(),
  payerAccountId: PAYER,
  bookedAtMs: NOW - 12 * DAY,
  saleEndsAtMs: NOW + 6 * DAY,
  eventStartsAtMs: NOW + 7 * DAY,
  orderStatus: 'CONFIRMED',
  refundableAmount: o.ticketPrice,
  lineNo: 1,
  ...o,
});

interface World {
  readonly lines: readonly CancellationOrderView[];
  readonly prior?: readonly CancellationRecord[];
  /** 결제 취소의 답(부른 차례). 다 쓰면 CANCELLED */
  readonly payments?: readonly PaymentCancelOutcome[];
  readonly ticket?: 'REFUND_NOW' | 'REFUND_AFTER_CLOSE';
  readonly begin?: WriteAnswer<'CREATED'>;
  readonly connected?: boolean;
}

/** 부른 차례 하나(log)와 받은 값을 남기는 조립 */
function rig(w: World) {
  const log: string[] = [];
  const begun: BeginApproval[] = [];
  const resumed: ResumeForApproval[] = [];
  const paid: { cancellationId: string; orderId: string; amount: number; reason: string }[] = [];
  const updates: { cancellationId: string; status: string }[] = [];
  const ticketCancels: { orderId: string; cancellationId: string; ticketIds: readonly string[] }[] = [];
  const answers = [...(w.payments ?? [])];
  const orders = {
    findByTicket: async () => undefined,
    findCancellation: async (id) => w.prior?.find((c) => c.cancellationId === id),
    approvalRefundOf: async () => [],
    byOrder: async (orderId) => {
      log.push(`byOrder ${orderId}`);
      return w.lines.filter((l) => l.orderId === orderId);
    },
    cancellationsOf: async (orderId) => {
      log.push(`cancellationsOf ${orderId}`);
      return (w.prior ?? []).filter((c) => c.orderId === orderId);
    },
  } satisfies CancellationOrders;
  const writes = {
    create: async () => {
      log.push('create');
      return { status: 'CREATED' as const };
    },
    updateStatus: async (q) => {
      log.push(`updateStatus ${q.status}`);
      updates.push({ cancellationId: q.cancellationId, status: q.status });
      return true;
    },
    scheduleRefundRetry: async () => true,
    markRefundFailed: async () => true,
    dueRefunds: async () => [],
  } satisfies CancellationWrites;
  const approvalWrites = {
    beginApproval: async (q: BeginApproval): Promise<WriteAnswer<'CREATED'>> => {
      log.push('beginApproval');
      begun.push(q);
      return w.begin ?? { status: 'CREATED' };
    },
    resumeForApproval: async (q: ResumeForApproval): Promise<WriteAnswer<'RESUMED'>> => {
      log.push('resumeForApproval');
      resumed.push(q);
      return { status: 'RESUMED' };
    },
  };
  const tickets = {
    cancel: async (q) => {
      log.push(`tickets.cancel ${q.orderId}`);
      ticketCancels.push({ orderId: q.orderId, cancellationId: q.cancellationId, ticketIds: q.ticketIds });
      return w.ticket ?? 'REFUND_NOW';
    },
  } satisfies TicketCancellations;
  const payments = {
    cancel: async (q) => {
      log.push(`payments.cancel ${q.orderId}`);
      paid.push({ cancellationId: q.cancellationId, orderId: q.orderId, amount: q.amount, reason: q.reason });
      return answers.shift() ?? 'CANCELLED';
    },
  } satisfies PaymentCancellations;
  const deps = { orders, writes, tickets, payments, clock: { now: () => NOW, monotonicMs: () => NOW }, ...(w.connected === false ? {} : { approvalWrites }) };
  const refunds = new ApprovalRefunds(deps);
  const run = (approvalId: string, input: ApprovalRefundInput) => refunds.execute(approvalId, input);
  return { run, log, begun, resumed, paid, updates, ticketCancels };
}

/** RFC 9562 §5.8 UUID 버전 8. 시험이 따로 계산한 기대값이다(구현의 함수를 가져오지 않는다) */
function uuidV8(seed: string): string {
  const hex = createHash('sha256').update(seed).digest('hex').slice(0, 32).split('');
  hex[12] = '8';
  hex[16] = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return hex.join('').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

const APPROVAL = '5f3e2d1c-0b9a-4877-8665-544332211000';
const ORDER_A = 'a1a1a1a1-0000-4000-8000-000000000001';
const ORDER_B = 'b2b2b2b2-0000-4000-8000-000000000002';
const TICKET_1 = 'c3c3c3c3-0000-4000-8000-000000000011';
const TICKET_2 = 'c3c3c3c3-0000-4000-8000-000000000012';
const TICKET_3 = 'c3c3c3c3-0000-4000-8000-000000000013';

/** 주문 A(표 둘, 100,000·80,000원)와 주문 B(표 하나, 70,000원) */
const THREE: readonly CancellationOrderView[] = [
  line({ orderId: ORDER_A, ticketId: TICKET_1, ticketPrice: 100_000, lineNo: 1 }),
  line({ orderId: ORDER_A, ticketId: TICKET_2, ticketPrice: 80_000, lineNo: 2 }),
  line({ orderId: ORDER_B, ticketId: TICKET_3, ticketPrice: 70_000, lineNo: 1 }),
];
const FAULT_ALL: ApprovalRefundInput = { kind: 'SYSTEM_FAULT_REFUND', orderId: ORDER_A, orderIds: [ORDER_B], amount: 250_000 };

describe('R-T54 단위 ① 실행 차례와 보내는 값', () => {
  test('R-T54 단위 ① 세부 1 [ASVS v5.0.0-2.3.3] 주문마다 취소 행을 금액보다 먼저 읽고, 티켓 취소가 모두 끝난 뒤 한 승인의 행 전부를 한 번에 적고, 그 뒤에만 행의 ID·금액 그대로 결제 취소를 부른다', async () => {
    const h = rig({ lines: THREE });
    const answer = await h.run(APPROVAL, FAULT_ALL);

    const index = (entry: string) => h.log.indexOf(entry);
    const lastOf = (prefix: string) => h.log.reduce((at, e, i) => (e.startsWith(prefix) ? i : at), -1);
    const firstOf = (prefix: string) => h.log.findIndex((e) => e.startsWith(prefix));
    for (const orderId of [ORDER_A, ORDER_B]) {
      expect(index(`cancellationsOf ${orderId}`)).toBeGreaterThanOrEqual(0);
      expect(index(`cancellationsOf ${orderId}`)).toBeLessThan(index(`byOrder ${orderId}`));
    }
    expect(h.log.filter((e) => e === 'beginApproval' || e === 'create')).toEqual(['beginApproval']);
    expect(lastOf('tickets.cancel')).toBeLessThan(index('beginApproval'));
    expect(index('beginApproval')).toBeLessThan(firstOf('payments.cancel'));

    expect(h.begun[0]!.rows.map((r) => [r.orderId, r.ticketId, r.refundAmount])).toEqual([
      [ORDER_A, TICKET_1, 100_000],
      [ORDER_A, TICKET_2, 80_000],
      [ORDER_B, TICKET_3, 70_000],
    ]);
    expect(h.paid).toEqual(h.begun[0]!.rows.map((r) => ({ cancellationId: r.cancellationId, orderId: r.orderId, amount: r.refundAmount, reason: 'EXCEPTION' })));
    expect(h.updates).toEqual(h.begun[0]!.rows.map((r) => ({ cancellationId: r.cancellationId, status: 'REFUNDED' })));
    expect(answer).toEqual({ status: 'REFUNDED', cancellationId: APPROVAL, refundAmount: 250_000 });
  });

  test('R-T54 단위 ① 세부 2 적는 값은 REFUND_PENDING·첫 재시도 1분 뒤이고, seen은 금액을 계산할 때 본 주문 상태와 무효가 아닌 취소 행의 수·환급액 합이다', async () => {
    const done = (ticketId: string, refundAmount: number, state: CancellationRecord['state'], kind?: string): CancellationRecord => ({ cancellationId: randomUUID(), orderId: ORDER_A, ticketId, refundAmount, state, refundAttempts: 0, ...(kind === undefined ? {} : { kind }) });
    const h = rig({
      lines: [line({ orderId: ORDER_A, ticketId: TICKET_1, ticketPrice: 100_000, refundableAmount: 95_000, orderStatus: 'PARTIALLY_REFUNDED' }), line({ orderId: ORDER_B, ticketId: TICKET_3, ticketPrice: 70_000 })],
      // 둘째 표는 환급 끝, 면제 5,000원도 환급 끝, 첫 표의 옛 취소는 무효(세지 않는다)
      prior: [done(TICKET_2, 80_000, 'REFUNDED'), done(randomUUID(), 5_000, 'REFUNDED', 'DISCRETIONARY_WAIVER'), done(TICKET_1, 33_000, 'VOIDED')],
    });
    await h.run(APPROVAL, { kind: 'DISCRETIONARY_WAIVER', orderId: ORDER_A, orderIds: [ORDER_B], amount: 120_000 });

    expect(h.begun).toHaveLength(1);
    const { rows, seen, ...head } = h.begun[0]!;
    expect(head).toEqual({ approvalId: APPROVAL, kind: 'DISCRETIONARY_WAIVER', reason: 'EXCEPTION', status: 'REFUND_PENDING', nowMs: NOW, actor: 'system:approval-refund', nextRefundAtMs: NOW + MINUTE });
    expect([...seen].sort((a, b) => a.orderId.localeCompare(b.orderId))).toEqual([
      { orderId: ORDER_A, orderStatus: 'PARTIALLY_REFUNDED', activeRows: 2, activeRefundSum: 85_000 },
      { orderId: ORDER_B, orderStatus: 'CONFIRMED', activeRows: 0, activeRefundSum: 0 },
    ]);
    expect(rows.map((r) => [r.orderId, r.refundAmount])).toEqual([
      [ORDER_A, 95_000],
      [ORDER_B, 25_000],
    ]);
  });

  test.each(['UNKNOWN', 'PENDING', 'REJECTED', 'REFUND_ACCOUNT_REQUIRED'] as const)(
    'R-T54 단위 ① 세부 3 앞 행의 답이 %s면 그 행은 REFUNDED로 바꾸지 않고, 같은 주문의 뒤 행은 부르지 않으며 다음 주문은 부르고 답은 REFUND_PENDING이다',
    async (outcome) => {
      const h = rig({ lines: THREE, payments: [outcome] });
      const answer = await h.run(APPROVAL, FAULT_ALL);
      expect(h.paid.map((p) => [p.orderId, p.amount])).toEqual([
        [ORDER_A, 100_000],
        [ORDER_B, 70_000],
      ]);
      expect(h.updates).toEqual([{ cancellationId: h.paid[1]!.cancellationId, status: 'REFUNDED' }]);
      expect(answer).toEqual({ status: 'REFUND_PENDING', cancellationId: APPROVAL, refundAmount: 250_000 });
    },
  );

  test('R-T54 단위 ① 세부 4 저장소가 CHANGED면 409 approval-refund-conflict, 이미 적힌 같은 승인(REPLAYED)이면 저장된 상태로 답하고, 둘 다 결제 취소는 0건이다', async () => {
    const input: ApprovalRefundInput = { kind: 'DISCRETIONARY_WAIVER', orderId: ORDER_B, amount: 50_000 };
    const changed = rig({ lines: THREE, begin: { status: 'CHANGED' } });
    await expect(changed.run(APPROVAL, input)).rejects.toMatchObject({ status: 409, type: expect.stringContaining('approval-refund-conflict') });

    const stored: CancellationRecord = { cancellationId: APPROVAL, orderId: ORDER_B, ticketId: randomUUID(), refundAmount: 50_000, state: 'REFUND_PENDING', refundAttempts: 0, kind: 'DISCRETIONARY_WAIVER' };
    const replayed = rig({ lines: THREE, begin: { status: 'REPLAYED', rows: [stored] } });
    expect(await replayed.run(APPROVAL, input)).toEqual({ status: 'REFUND_PENDING', cancellationId: APPROVAL, refundAmount: 50_000 });

    // 같은 승인 ID에 금액이 다른 행이 먼저 적혀 있으면 앞머리 대조와 같은 409다
    const mismatched = rig({ lines: THREE, begin: { status: 'REPLAYED', rows: [{ ...stored, refundAmount: 49_999 }] } });
    await expect(mismatched.run(APPROVAL, input)).rejects.toMatchObject({ status: 409, type: expect.stringContaining('approval-refund-conflict') });
    expect([changed.paid, replayed.paid, mismatched.paid]).toEqual([[], [], []]);
  });

  test.each([
    { name: '입장 시작 뒤면 티켓도 취소하지 않고', started: true, ticket: 'REFUND_NOW' as const, tickets: 0 },
    { name: 'ticket-svc가 REFUND_AFTER_CLOSE로 답하면', started: false, ticket: 'REFUND_AFTER_CLOSE' as const, tickets: 1 },
  ])('R-T54 단위 ① 세부 5 $name 모든 주문의 행을 한 번에 REQUESTED·마감 뒤 환급 시각(공연 시작 + 50시간)으로 적고 첫 재시도 시각은 비우며 결제 취소는 0건이다', async ({ started, ticket, tickets }) => {
    const lines = THREE.map((l) => (started ? { ...l, entryOpensAtMs: NOW - 1 } : l));
    const h = rig({ lines, ticket });
    expect(await h.run(APPROVAL, FAULT_ALL)).toEqual({ status: 'REQUESTED', cancellationId: APPROVAL, refundAmount: 250_000 });
    expect(h.begun).toHaveLength(1);
    expect(h.begun[0]).toMatchObject({ status: 'REQUESTED', refundDueAtMs: NOW + 7 * DAY + 50 * 3_600_000 });
    expect(h.begun[0]!.nextRefundAtMs).toBeUndefined();
    expect(h.begun[0]!.rows.map((r) => r.refundAmount)).toEqual([100_000, 80_000, 70_000]);
    expect(h.paid).toEqual([]);
    expect(h.log.filter((e) => e.startsWith('tickets.cancel'))).toHaveLength(tickets);
  });

  test('R-T54 단위 ① 세부 6 보류 취소 이어 받기도 먼저 적고(resumeForApproval, 첫 재시도 1분 뒤) 그 행의 ID·금액으로 결제 취소를 부른 뒤 REFUNDED로 바꾼다', async () => {
    const held: CancellationRecord = { cancellationId: 'd4d4d4d4-0000-4000-8000-000000000021', orderId: ORDER_B, ticketId: TICKET_3, refundAmount: 49_000, state: 'REQUESTED', refundAttempts: 0 };
    const h = rig({ lines: THREE, prior: [held] });
    expect(await h.run(APPROVAL, { kind: 'SYSTEM_FAULT_REFUND', orderId: held.cancellationId, amount: 49_000 })).toEqual({ status: 'REFUNDED', cancellationId: held.cancellationId, refundAmount: 49_000 });
    expect(h.resumed).toEqual([
      { approvalId: APPROVAL, kind: 'SYSTEM_FAULT_REFUND', nowMs: NOW, nextRefundAtMs: NOW + MINUTE, cancellations: [{ cancellationId: held.cancellationId, orderId: ORDER_B, refundAmount: 49_000 }] },
    ]);
    expect(h.log.filter((e) => !/^(byOrder|cancellationsOf) /.test(e))).toEqual(['resumeForApproval', `payments.cancel ${ORDER_B}`, 'updateStatus REFUNDED']);
    expect(h.paid).toEqual([{ cancellationId: held.cancellationId, orderId: ORDER_B, amount: 49_000, reason: 'EXCEPTION' }]);
  });

  test('R-T54 단위 ① 세부 7 끝나지 않은 재량 면제 행이 있으면 면제·시스템 잘못 환불 모두 409이고 티켓·결제·행 쓰기가 0건이다(ADR-0423 결정 8)', async () => {
    const waiver: CancellationRecord = { cancellationId: randomUUID(), orderId: ORDER_B, ticketId: randomUUID(), refundAmount: 10_000, state: 'REFUND_PENDING', refundAttempts: 0, kind: 'DISCRETIONARY_WAIVER' };
    for (const kind of ['DISCRETIONARY_WAIVER', 'SYSTEM_FAULT_REFUND'] as const) {
      const h = rig({ lines: [line({ orderId: ORDER_B, ticketId: TICKET_3, ticketPrice: 70_000, refundableAmount: 60_000 })], prior: [waiver] });
      await expect(h.run(APPROVAL, { kind, orderId: ORDER_B, amount: 60_000 }), kind).rejects.toMatchObject({ status: 409, type: expect.stringContaining('approval-refund-conflict') });
      expect(h.log.filter((e) => !/^(byOrder|cancellationsOf) /.test(e)), kind).toEqual([]);
    }
  });
});

describe('R-T54 ⑨ 세부 2 입장 시작 뒤 티켓 유무의 갈래', () => {
  const opened = { entryOpensAtMs: NOW - 1 };
  const ticketed = line({ orderId: ORDER_A, ticketId: TICKET_1, ticketPrice: 100_000, ...opened });
  /** 티켓 없이 닫힌 주문의 항목(byOrder는 티켓이 없으면 빈 글을 준다) */
  const closed = line({ orderId: ORDER_B, ticketId: '', ticketPrice: 10_000, orderStatus: 'FAILED', ...opened });
  const calls = (h: ReturnType<typeof rig>) => h.log.filter((e) => !/^(byOrder|cancellationsOf) /.test(e));

  test('R-T54 ⑨ 세부 2 (단위) 입장 시작 뒤 티켓이 있는 항목만이면 REQUESTED로 기다리고, 티켓이 없는 항목만이면 REFUND_PENDING으로 적어 바로 결제 취소를 부른다(티켓 호출은 둘 다 0건)', async () => {
    const waits = rig({ lines: [ticketed] });
    expect((await waits.run(APPROVAL, { kind: 'SYSTEM_FAULT_REFUND', orderId: ORDER_A, amount: 100_000 })).status).toBe('REQUESTED');
    expect(calls(waits)).toEqual(['beginApproval']);

    const sends = rig({ lines: [closed] });
    expect((await sends.run(APPROVAL, { kind: 'SYSTEM_FAULT_REFUND', orderId: ORDER_B, amount: 10_000 })).status).toBe('REFUNDED');
    expect(calls(sends)).toEqual(['beginApproval', `payments.cancel ${ORDER_B}`, 'updateStatus REFUNDED']);
    expect(sends.begun[0]).toMatchObject({ status: 'REFUND_PENDING', nextRefundAtMs: NOW + MINUTE });
    expect(sends.begun[0]!.refundDueAtMs).toBeUndefined();
  });

  test.each([
    { name: '한 주문 안에', other: { ...closed, orderId: ORDER_A, lineNo: 2 }, orderIds: [] },
    { name: '두 주문에', other: closed, orderIds: [ORDER_B] },
  ])('R-T54 ⑨ 세부 2 (단위) $name 티켓이 있는 항목과 없는 항목이 섞이면 입장 시작 전후 모두 409 approval-refund-conflict이고 티켓·행 쓰기·결제 호출이 0건이다', async ({ other, orderIds }) => {
    for (const entryOpensAtMs of [NOW - 1, NOW + DAY]) {
      const h = rig({ lines: [ticketed, other].map((l) => ({ ...l, entryOpensAtMs })) });
      await expect(h.run(APPROVAL, { kind: 'SYSTEM_FAULT_REFUND', orderId: ORDER_A, orderIds, amount: 110_000 })).rejects.toMatchObject({ status: 409, type: expect.stringContaining('approval-refund-conflict') });
      expect(calls(h)).toEqual([]);
    }
  });

  test('R-T54 ⑨ 세부 2 (단위) 남은 금액이 없는 티켓 항목은 섞임으로 세지 않고, 재량 면제는 섞여도 지금처럼 나간다', async () => {
    const spent = rig({ lines: [{ ...ticketed, refundableAmount: 0 }, { ...closed, orderId: ORDER_A, lineNo: 2 }] });
    expect((await spent.run(APPROVAL, { kind: 'SYSTEM_FAULT_REFUND', orderId: ORDER_A, amount: 10_000 })).status).toBe('REFUNDED');
    expect(spent.paid.map((p) => p.amount)).toEqual([10_000]);

    const waiver = rig({ lines: [ticketed, closed] });
    expect((await waiver.run(APPROVAL, { kind: 'DISCRETIONARY_WAIVER', orderId: ORDER_A, orderIds: [ORDER_B], amount: 105_000 })).status).toBe('REFUNDED');
    expect(waiver.paid.map((p) => p.amount)).toEqual([100_000, 5_000]);
  });

  test('R-T54 ⑨ 세부 2 (단위) 티켓 없는 닫힌 주문이어도 미성년자 계약 취소는 입장 시작 뒤 409 minor-contract-entry-started이고 호출이 0건이다', async () => {
    const h = rig({ lines: [closed] });
    await expect(h.run(APPROVAL, { kind: 'MINOR_CONTRACT_CANCEL', orderId: ORDER_B, amount: 10_000 })).rejects.toMatchObject({ status: 409, type: expect.stringContaining('minor-contract-entry-started') });
    expect(calls(h)).toEqual([]);
  });
});

describe('R-T54 단위 ② 취소 ID', () => {
  test('R-T54 단위 ② 세부 1 [ASVS v5.0.0-2.3.4] 첫 주문 첫 행은 승인 ID, 같은 주문의 둘째 행은 승인·주문·항목 열쇠, 다음 주문 첫 행은 승인·주문에서 정한 UUID 버전 8이고, 새 인스턴스로 다시 계산해도 같다', async () => {
    const runs = [rig({ lines: THREE }), rig({ lines: THREE })];
    for (const h of runs) await h.run(APPROVAL, FAULT_ALL);
    const expected = [APPROVAL, uuidV8(`approval-refund:${APPROVAL}:${ORDER_A}:${TICKET_2}`), uuidV8(`approval-refund:${APPROVAL}:${ORDER_B}`)];
    for (const h of runs) expect(h.begun.flatMap((b) => b.rows.map((r) => r.cancellationId))).toEqual(expected);
    expect(new Set(expected).size).toBe(3);
  });

  test('R-T54 단위 ② 세부 2 행을 적기 전에 부르는 티켓 취소도 주문마다 그 주문 첫 행의 취소 ID를 쓴다(멈춘 실행의 다시 부름이 ticket-svc에 같은 요청이 된다)', async () => {
    const h = rig({ lines: THREE });
    await h.run(APPROVAL, FAULT_ALL);
    expect(h.ticketCancels).toEqual([
      { orderId: ORDER_A, cancellationId: APPROVAL, ticketIds: [TICKET_1, TICKET_2] },
      { orderId: ORDER_B, cancellationId: uuidV8(`approval-refund:${APPROVAL}:${ORDER_B}`), ticketIds: [TICKET_3] },
    ]);
  });
});

describe('R-T54 단위 ③ 쓰기 연결이 없음', () => {
  const held: CancellationRecord = { cancellationId: 'd4d4d4d4-0000-4000-8000-000000000031', orderId: ORDER_B, ticketId: TICKET_3, refundAmount: 49_000, state: 'REQUESTED', refundAttempts: 0 };
  test.each([
    { name: '시스템 잘못 환불', input: FAULT_ALL, prior: [] },
    { name: '재량 면제', input: { kind: 'DISCRETIONARY_WAIVER', orderId: ORDER_B, amount: 50_000 } satisfies ApprovalRefundInput, prior: [] },
    { name: '미성년자 계약 취소', input: { kind: 'MINOR_CONTRACT_CANCEL', orderId: ORDER_B, amount: 70_000 } satisfies ApprovalRefundInput, prior: [] },
    { name: '보류 취소 이어 받기', input: { kind: 'SYSTEM_FAULT_REFUND', orderId: held.cancellationId, amount: 49_000 } satisfies ApprovalRefundInput, prior: [held] },
  ])('R-T54 단위 ③ approvalWrites 없이 조립한 $name 실행은 티켓·결제·행 쓰기 호출 없이 409 approval-refund-conflict다', async ({ input, prior }) => {
    const h = rig({ lines: THREE, prior, connected: false });
    await expect(h.run(APPROVAL, input)).rejects.toMatchObject({ status: 409, type: expect.stringContaining('approval-refund-conflict') });
    expect(h.log.filter((e) => !/^(byOrder|cancellationsOf) /.test(e))).toEqual([]);
  });

  test('R-T54 단위 ③ 세부 2 운영 start.ts의 환불 조립은 approvalWrites에 writes와 같은 저장소를 넘긴다(선택 칸이라 빠뜨려도 형 오류 없이 모든 승인 환불이 409가 되므로 글로 본다)', () => {
    // 줄 주석은 뺀다(주석으로 막은 줄이 통과하지 않게)
    const start = readFileSync(new URL('../src/start.ts', import.meta.url), 'utf8')
      .replace(/\r\n/g, '\n')
      .replace(/\/\/.*$/gm, '');
    const refund = /\n {4}refund = \{\n([\s\S]*?)\n {4}\};/.exec(start)?.[1];
    expect(refund, 'start.ts에 refund = { … } 조립이 있다').toBeDefined();
    const writes = /^ {6}writes: (\w+),$/m.exec(refund!)?.[1];
    expect(writes, '환불 조립에 writes가 있다').toBeDefined();
    expect(start).toMatch(new RegExp(`\\bconst ${writes} = new DrizzleCancellationWrites\\(database,`));
    expect(/^ {6}approvalWrites: (\w+),$/m.exec(refund!)?.[1]).toBe(writes);
  });
});
