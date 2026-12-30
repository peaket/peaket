// P-T80 ②·⑦·⑩·⑪·⑯(payment 몫) 운영 결제 도구 payment-svc 쪽 시험(FEAT-payment-ops-tools-2026-12-18, ADR-0477, docs/features/payment.md §4.1·§8).
// 이 파일이 기대하는 새 공개 이름(구현 담당이 server.ts에서 다시 내보낸다):
// - `PaymentTools`: getPgLookup·refundResendCheck·ledgerCorrectionCheck·recordLedgerCorrection 유스케이스
// - `redactPgRaw`·`REDACTED_VALUE`·`PG_RAW_MAX_BYTES`: domain/payment-tool.ts의 순수 가림·상한 함수와 값
// - `HttpPaymentOpsApprovalVerifier`: ops 내부 `/internal/v1/payment-ops-actions/{approvalId}` 확인기
// - PaymentTools 생성 인자: { store, gateways:{of(pg)}, guards:{of(pg)}, clock, approvalVerifier, log? }.
//   메서드: getPgLookup({orderId?|paymentId?}), refundResendCheck(input), ledgerCorrectionCheck(input), recordLedgerCorrection(input).
// - PaymentTools가 쓰는 메모리 저장소 포트(이 시험이 fake로 끼운다):
//   readPayment({orderId?|paymentId?})→payment|undefined · listCancelRows(paymentId)→row[] · findCorrection(approvalId)→correction|undefined ·
//   findCorrectionByAttempt(paymentId, cancellationId, attempt)→correction|undefined ·
//   recordCorrection({approvalId,domain,targetId,orderId,paymentId,cancellationId,attempt,amount,pg,pgCanceledTotal,nowMs}) →
//     {status:'RECORDED',correction} | {status:'ATTEMPT_CONFLICT'} | {status:'APPROVAL_CONFLICT',correction} | {status:'PRECONDITION_FAILED'}
// - 결제사 어댑터 fake는 기존 PaymentGatewayPort 모양에 `rawQuery`를 더해 쓴다.
// 모든 시험은 메모리·fetch 대역·fakeClock이며 실제 네트워크·대기를 쓰지 않는다.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { fakeClock } from '@peaket/platform';
import { PaymentTools, HttpPaymentOpsApprovalVerifier, redactPgRaw, REDACTED_VALUE, PG_RAW_MAX_BYTES } from '../src/modules/payment/server.js';
import { PgCircuitOpenError } from '../src/modules/payment/domain/pg-circuit.js';
import { TossPaymentGateway } from '../src/modules/payment/adapters/pg/toss-gateway.js';

const NOW = Date.parse('2026-12-18T01:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PAYMENT_ID = '0195f3a0-0000-7000-8000-00000000a001';
const ORDER_ID = '0195f3a0-0000-7000-8000-00000000b001';
const CANCELLATION = '0195f3a0-0000-7000-8000-00000000c001';
const OTHER_CANCELLATION = '0195f3a0-0000-7000-8000-00000000c002';
const TOSS_REF = 'tpk_payment_tools_test_0001';
const REQUESTER = '0195f3a0-0000-7000-8000-00000000d001';
const APPROVER = '0195f3a0-0000-7000-8000-00000000d002';
const APPROVAL = '0195f3a0-0000-7000-8000-00000000e001';

const idemKeyOf = (cancellationId: string, attempt: number) => (attempt === 0 ? `cancel-${cancellationId}` : `cancel-${cancellationId}-a${attempt}`);

type CancelStatus = 'REQUESTED' | 'CANCEL_PENDING' | 'CANCELED' | 'FAILED';

interface PaymentRow {
  paymentId: string;
  orderId: string;
  pg: 'TOSS' | 'PORTONE' | 'SIMULATOR';
  paymentRef: string;
  amount: number;
  cancelledAmount: number;
  status: 'APPROVED' | 'PARTIAL_CANCELED' | 'CANCELED' | 'FAILED' | 'UNKNOWN' | 'READY' | 'AWAITING_DEPOSIT';
  virtualAccountPaid: boolean;
}

interface CancelRow {
  id: string;
  paymentId: string;
  idemKey: string;
  cancellationId: string;
  attempt: number;
  amount: number;
  status: CancelStatus;
  expectedBalance: number;
  failReason: string | null;
  reason: string;
  fullCancel: boolean;
  createdAtMs: number;
  canceledAtMs: number | null;
}

interface CorrectionRow {
  approvalId: string;
  domain: 'TICKET' | 'GOODS';
  targetId: string;
  orderId: string;
  paymentId: string;
  cancellationId: string;
  attempt: number;
  amount: number;
  pg: 'TOSS' | 'PORTONE' | 'SIMULATOR';
  result: Record<string, unknown>;
  createdAtMs: number;
  correctedAtMs: number;
}

function defaultPayment(over: Partial<PaymentRow> = {}): PaymentRow {
  return {
    paymentId: PAYMENT_ID,
    orderId: ORDER_ID,
    pg: 'TOSS',
    paymentRef: TOSS_REF,
    amount: 50_000,
    cancelledAmount: 10_000,
    status: 'PARTIAL_CANCELED',
    virtualAccountPaid: false,
    ...over,
  };
}

function cancelRow(over: Partial<CancelRow> = {}): CancelRow {
  const cancellationId = over.cancellationId ?? CANCELLATION;
  const attempt = over.attempt ?? 0;
  const payment = over.paymentId ?? PAYMENT_ID;
  return {
    id: `row-${cancellationId}-${attempt}`,
    paymentId: payment,
    idemKey: idemKeyOf(cancellationId, attempt),
    cancellationId,
    attempt,
    amount: 8_000,
    status: 'REQUESTED',
    expectedBalance: 40_000,
    failReason: null,
    reason: '관객 취소',
    fullCancel: false,
    createdAtMs: NOW - DAY,
    canceledAtMs: null,
    ...over,
  };
}

/** PaymentTools가 쓰는 저장소 포트의 시험용 메모리 fake. 쓰임새가 부르는 이름과 같은 메서드를 갖는다 */
function memoryStore(payment: PaymentRow | undefined, cancels: CancelRow[] = [cancelRow()]) {
  const payments = new Map<string, PaymentRow>();
  if (payment) payments.set(payment.paymentId, { ...payment });
  const cancelRows = cancels.map((c) => ({ ...c }));
  const corrections = new Map<string, CorrectionRow>();
  let writes = 0;
  const state = {
    payments,
    cancelRows,
    corrections,
    get writes() {
      return writes;
    },
    forceAttemptConflict: false,
    forceApprovalConflict: null as CorrectionRow | null,
    readPayment: async (q: { orderId?: string; paymentId?: string }) => {
      const found = q.paymentId ? payments.get(q.paymentId) : [...payments.values()].find((p) => p.orderId === q.orderId);
      return found ? { ...found } : undefined;
    },
    listCancelRows: async (paymentId: string) => cancelRows.filter((r) => r.paymentId === paymentId).map((r) => ({ ...r })),
    findCorrection: async (approvalId: string) => {
      const c = corrections.get(approvalId);
      return c ? { ...c, result: { ...c.result } } : undefined;
    },
    findCorrectionByAttempt: async (paymentId: string, cancellationId: string, attempt: number) => {
      const c = [...corrections.values()].find((x) => x.paymentId === paymentId && x.cancellationId === cancellationId && x.attempt === attempt);
      return c ? { ...c, result: { ...c.result } } : undefined;
    },
    recordCorrection: async (input: {
      approvalId: string;
      domain: 'TICKET' | 'GOODS';
      targetId: string;
      orderId: string;
      paymentId: string;
      cancellationId: string;
      attempt: number;
      amount: number;
      pg: PaymentRow['pg'];
      pgCanceledTotal: number;
      nowMs: number;
    }) => {
      if (state.forceAttemptConflict) return { status: 'ATTEMPT_CONFLICT' };
      if (state.forceApprovalConflict) return { status: 'APPROVAL_CONFLICT', correction: state.forceApprovalConflict };
      if (corrections.has(input.approvalId)) return { status: 'APPROVAL_CONFLICT', correction: corrections.get(input.approvalId)! };
      if ([...corrections.values()].some((c) => c.paymentId === input.paymentId && c.cancellationId === input.cancellationId && c.attempt === input.attempt)) {
        return { status: 'ATTEMPT_CONFLICT' };
      }
      const p = payments.get(input.paymentId);
      const row = cancelRows.find((r) => r.paymentId === input.paymentId && r.cancellationId === input.cancellationId && r.attempt === input.attempt);
      const chain = cancelRows.filter((r) => r.paymentId === input.paymentId && r.cancellationId === input.cancellationId);
      const otherInProgress = cancelRows.some((r) => r.paymentId === input.paymentId && !(r.cancellationId === input.cancellationId && r.attempt === input.attempt) && (r.status === 'REQUESTED' || r.status === 'CANCEL_PENDING'));
      if (
        !p ||
        !row ||
        (p.status !== 'APPROVED' && p.status !== 'PARTIAL_CANCELED') ||
        row.status === 'CANCELED' ||
        row.amount !== input.amount ||
        chain.some((r) => r.status === 'CANCELED') ||
        otherInProgress ||
        p.cancelledAmount + row.amount > p.amount ||
        p.cancelledAmount + row.amount > input.pgCanceledTotal ||
        p.cancelledAmount >= input.pgCanceledTotal
      ) {
        return { status: 'PRECONDITION_FAILED' };
      }
      writes++;
      row.status = 'CANCELED';
      row.failReason = null;
      row.canceledAtMs = input.nowMs;
      p.cancelledAmount += row.amount;
      p.status = p.cancelledAmount >= p.amount ? 'CANCELED' : 'PARTIAL_CANCELED';
      const result = {
        outcome: 'RECORDED',
        approvalId: input.approvalId,
        paymentId: p.paymentId,
        orderId: input.orderId,
        cancellationId: input.cancellationId,
        attempt: input.attempt,
        targetId: input.targetId,
        amount: input.amount,
        paymentStatus: p.status,
        cancelledAmount: p.cancelledAmount,
        rowStatus: 'CANCELED',
        recordedAt: new Date(input.nowMs).toISOString(),
      };
      const correction: CorrectionRow = {
        approvalId: input.approvalId,
        domain: input.domain,
        targetId: input.targetId,
        orderId: input.orderId,
        paymentId: input.paymentId,
        cancellationId: input.cancellationId,
        attempt: input.attempt,
        amount: input.amount,
        pg: input.pg,
        result,
        createdAtMs: input.nowMs,
        correctedAtMs: input.nowMs,
      };
      corrections.set(input.approvalId, correction);
      return { status: 'RECORDED', correction };
    },
  };
  return state;
}

function rawFound(over: {
  raw?: Record<string, unknown>;
  orderId?: string;
  paymentKey?: string;
  status?: 'APPROVED' | 'PARTIAL_CANCELED';
  totalAmount?: number;
  balanceAmount?: number;
  successfulAmounts?: number[];
  pending?: boolean;
  known?: boolean;
} = {}) {
  const successfulAmounts = over.successfulAmounts ?? [10_000];
  const totalAmount = over.totalAmount ?? 50_000;
  const balanceAmount = over.balanceAmount ?? totalAmount - successfulAmounts.reduce((s, a) => s + a, 0);
  const raw = over.raw ?? {
    paymentKey: over.paymentKey ?? TOSS_REF,
    orderId: over.orderId ?? ORDER_ID,
    status: over.status ?? 'APPROVED',
    totalAmount,
    balanceAmount,
    cancels: successfulAmounts.map((cancelAmount) => ({ cancelAmount, cancelStatus: 'DONE' })),
  };
  return {
    outcome: 'FOUND' as const,
    raw,
    statusNormalized: over.status === 'PARTIAL_CANCELED' ? ('PARTIAL_CANCELED' as const) : ('APPROVED' as const),
    totalAmount,
    balanceAmount,
    cancelSummary: {
      known: over.known ?? true,
      successfulAmounts,
      pending: over.pending ?? false,
    },
  };
}

function harness(o: { payment?: PaymentRow; cancels?: CancelRow[]; rawQuery?: (ref: string, options?: { timeoutMs?: number }) => Promise<unknown>; guardClosed?: boolean; verifier?: unknown } = {}) {
  const clock = fakeClock({ now: NOW });
  // 생략과 명시적 payment: undefined를 가른다. undefined는 결제 행이 없는 상태다
  const store = memoryStore('payment' in o ? o.payment : defaultPayment(), 'cancels' in o ? o.cancels : undefined);
  const calls = { rawQuery: [] as { ref: string; timeoutMs?: number }[], cancel: [] as unknown[], guardKinds: [] as string[] };
  const gateway = {
    pg: 'TOSS',
    capabilities: () => ({ serverConfirm: true, confirmDeadlineMs: 600_000, partialCancel: true, webhookSignature: false, idempotencyRetentionMs: 1, callsPerSecond: 300, redirectCheckout: true }),
    query: async () => ({ kind: 'UNKNOWN' }),
    cancel: async (c: unknown) => {
      calls.cancel.push(c);
      throw new Error('이 시험에서 결제사 취소를 부르면 안 된다');
    },
    rawQuery: async (ref: string, options?: { timeoutMs?: number }) => {
      calls.rawQuery.push({ ref, ...(options?.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }) });
      return o.rawQuery ? o.rawQuery(ref, options) : rawFound();
    },
  };
  const guard = {
    circuitClosed: () => !o.guardClosed,
    admitsQuery: () => !o.guardClosed,
    tryTakeToken: () => true,
    run: async <T>(action: () => Promise<T>, _isOutage: (a: T) => boolean, kind: string): Promise<T> => {
      calls.guardKinds.push(kind);
      if (o.guardClosed) throw new PgCircuitOpenError();
      return action();
    },
    takeQueryTokens: () => 1,
    noteTrialClaimed: () => undefined,
    noteThrottled: () => false,
    refundTokens: () => undefined,
  };
  const logs: Record<string, unknown>[] = [];
  const log = {
    info: (o: unknown, msg?: string) => void logs.push({ level: 'info', o, msg }),
    warn: (o: unknown, msg?: string) => void logs.push({ level: 'warn', o, msg }),
    error: (o: unknown, msg?: string) => void logs.push({ level: 'error', o, msg }),
  };
  const verifier = o.verifier ?? { verify: async () => undefined };
  const tools: any = new PaymentTools({
    store,
    gateways: { of: (pg: string) => (pg === 'TOSS' ? gateway : undefined) },
    guards: { of: (pg: string) => (pg === 'TOSS' ? guard : undefined) },
    clock,
    approvalVerifier: verifier,
    log,
  } as never);
  return { tools, store, gateway, guard, calls, logs, clock, verifier, rawFound };
}

const resendInput = (over: Record<string, unknown> = {}) => ({
  action: 'REFUND_RESEND',
  domain: 'TICKET',
  targetId: CANCELLATION,
  orderId: ORDER_ID,
  cancellationId: CANCELLATION,
  attempt: 0,
  amount: 8_000,
  ...over,
});

const correctionInput = (over: Record<string, unknown> = {}) => ({
  action: 'RECORD_PG_REFUND',
  domain: 'TICKET',
  targetId: CANCELLATION,
  orderId: ORDER_ID,
  cancellationId: CANCELLATION,
  attempt: 1,
  amount: 8_000,
  ...over,
});

function correctionFacts(over: Record<string, unknown> = {}) {
  return {
    approvalId: APPROVAL,
    kind: 'PAYMENT_LEDGER_CORRECTION',
    action: 'RECORD_PG_REFUND',
    domain: 'TICKET',
    targetId: CANCELLATION,
    orderId: ORDER_ID,
    cancellationId: CANCELLATION,
    attempt: 1,
    amount: 8_000,
    pg: 'TOSS',
    status: 'EXECUTING',
    requiredApprovals: 2,
    requestedBy: REQUESTER,
    approvals: [APPROVER],
    approvedBy: APPROVER,
    approvedAt: new Date(NOW).toISOString(),
    resultCode: null,
    ...over,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('P-T80 ② 결제사 원문 가림과 32KiB 상한', () => {
  test('P-T80 ② 민감 키는 대소문자·부분 일치로 재귀 가림하고 안전한 키는 남긴다', () => {
    const input = {
      orderId: ORDER_ID,
      paymentKey: TOSS_REF,
      status: 'DONE',
      totalAmount: 50_000,
      customerKey: 'ck_live_1',
      BUYER: { name: '홍길동', nested: { purchaserId: 'p1' } },
      card: { number: '4330-1234-****-123*' },
      email: 'buyer@example.com',
      PhoneNumber: '010-1234-5678',
      mobile: '01099998888',
      accountNumber: '110-222-333333',
      accountNo: '999',
      refundAccount: { bank: '88' },
      refundReceiveAccount: { bank: '88', accountNumber: '110' },
      holderName: '김예금',
      remitteeName: '김수령',
      ownerName: '김소유',
      secret: 's3cr3t',
      paymentToken: 'tok_abc',
      password: 'pw',
      cancels: [{ cancelAmount: 10_000, cancelStatus: 'DONE', cardNumber: 'x', holderName: 'y' }],
      nested: { list: [{ EmailAddress: 'a@b.c', safe: 'keep' }] },
    };
    const out = redactPgRaw(input as Record<string, unknown>);
    expect(out.rawTruncated).toBe(false);
    const r = out.raw as Record<string, any>;
    expect(r.orderId).toBe(ORDER_ID);
    expect(r.paymentKey).toBe(TOSS_REF);
    expect(r.status).toBe('DONE');
    expect(r.totalAmount).toBe(50_000);
    expect(r.cancels[0].cancelAmount).toBe(10_000);
    expect(r.cancels[0].cancelStatus).toBe('DONE');
    expect(r.nested.list[0].safe).toBe('keep');
    for (const key of [
      'customerKey',
      'BUYER',
      'card',
      'email',
      'PhoneNumber',
      'mobile',
      'accountNumber',
      'accountNo',
      'refundAccount',
      'refundReceiveAccount',
      'holderName',
      'remitteeName',
      'ownerName',
      'secret',
      'paymentToken',
      'password',
    ]) {
      expect(r[key], key).toBe(REDACTED_VALUE);
    }
    expect(r.cancels[0].cardNumber).toBe(REDACTED_VALUE);
    expect(r.cancels[0].holderName).toBe(REDACTED_VALUE);
    expect(r.nested.list[0].EmailAddress).toBe(REDACTED_VALUE);
    expect(REDACTED_VALUE).toBe('[REDACTED]');
  });

  test('P-T80 ② 가린 JSON UTF-8이 32,768바이트 이하면 raw를 싣고 넘으면 raw 없이 rawTruncated=true다(ASCII·한글 다중 바이트 경계)', async () => {
    expect(PG_RAW_MAX_BYTES).toBe(32_768);
    const sizedAscii = (size: number) => {
      const base = { orderId: ORDER_ID, pad: '' };
      const pad = 'a'.repeat(size - Buffer.byteLength(JSON.stringify(base), 'utf8'));
      const raw = { orderId: ORDER_ID, pad };
      expect(Buffer.byteLength(JSON.stringify(raw), 'utf8')).toBe(size);
      return raw;
    };
    const sizedUtf8 = (size: number) => {
      const base = { orderId: ORDER_ID, pad: '' };
      const room = size - Buffer.byteLength(JSON.stringify(base), 'utf8');
      const korean = '가'.repeat(Math.floor(room / 3));
      const pad = korean + 'a'.repeat(room - Buffer.byteLength(korean, 'utf8'));
      const raw = { orderId: ORDER_ID, pad };
      expect(Buffer.byteLength(JSON.stringify(raw), 'utf8')).toBe(size);
      // UTF-16 글자 수로 재는 틀린 구현은 이 표본에서도 32,768 미만으로 본다
      expect(JSON.stringify(raw).length).toBeLessThan(20_000);
      return raw;
    };
    for (const [name, sized] of [
      ['ASCII', sizedAscii],
      ['한글 UTF-8', sizedUtf8],
    ] as const) {
      const atLimit = redactPgRaw(sized(32_768));
      expect(atLimit.rawTruncated, name).toBe(false);
      expect(atLimit.raw, name).toBeDefined();
      const over = redactPgRaw(sized(32_769));
      expect(over.rawTruncated, name).toBe(true);
      expect(over, name).not.toHaveProperty('raw');

      const fs = harness({ rawQuery: async () => rawFound({ raw: sized(32_769) }) });
      const lookupOver = await fs.tools.getPgLookup({ orderId: ORDER_ID });
      expect(lookupOver.lookup.outcome, name).toBe('FOUND');
      expect(lookupOver.lookup.rawTruncated, name).toBe(true);
      expect(lookupOver.lookup, name).not.toHaveProperty('raw');
      // 정규화 요약은 상한과 상관없이 그대로다
      expect(lookupOver.lookup.cancelSummary, name).toEqual({ known: true, successfulAmounts: [10_000], pending: false });
      expect(lookupOver.lookup.totalAmount, name).toBe(50_000);

      const at = harness({ rawQuery: async () => rawFound({ raw: sized(32_768) }) });
      const lookupAt = await at.tools.getPgLookup({ orderId: ORDER_ID });
      expect(lookupAt.lookup.rawTruncated, name).toBe(false);
      expect(lookupAt.lookup.raw.orderId, name).toBe(ORDER_ID);
    }
  });

  test('P-T80 ② 조회 응답은 정규화 결제·취소 행·취소 요약과 가린 원문만 싣고 비JSON 200 원문 글을 남기지 않는다', async () => {
    const fs = harness({
      cancels: [cancelRow()],
      rawQuery: async () => {
        const raw = { paymentKey: TOSS_REF, orderId: ORDER_ID, status: 'PARTIAL_CANCELED', totalAmount: 50_000, balanceAmount: 40_000, card: { number: '4330-****' }, buyerEmail: 'b@e.c' };
        return rawFound({ status: 'PARTIAL_CANCELED', raw });
      },
    });
    const out = await fs.tools.getPgLookup({ orderId: ORDER_ID });
    expect(out.payment).toMatchObject({ paymentId: PAYMENT_ID, orderId: ORDER_ID, pg: 'TOSS', paymentRef: TOSS_REF, amount: 50_000, cancelledAmount: 10_000, status: 'PARTIAL_CANCELED' });
    expect(out.cancellations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ idemKey: `cancel-${CANCELLATION}`, attempt: 0, amount: 8_000, status: 'REQUESTED', expectedBalance: 40_000 }),
      ]),
    );
    expect(out.lookup).toMatchObject({
      outcome: 'FOUND',
      statusNormalized: 'PARTIAL_CANCELED',
      totalAmount: 50_000,
      balanceAmount: 40_000,
      cancelSummary: { known: true, successfulAmounts: [10_000], pending: false },
      rawTruncated: false,
    });
    expect(out.lookup.raw.card).toBe(REDACTED_VALUE);
    expect(out.lookup.raw.buyerEmail).toBe(REDACTED_VALUE);
    expect(JSON.stringify(out)).not.toContain('b@e.c');
    expect(fs.calls.guardKinds).toEqual(['query']);

    // 200이지만 JSON이 아닌 응답의 원문 글은 응답에 남지 않는다(실제 토스 모양 어댑터로 확인)
    const fetchImpl: typeof fetch = async () => new Response('<html>비밀이 담긴 비JSON 원문</html>', { status: 200 });
    const realGateway = new TossPaymentGateway({ baseUrl: 'http://pg.test', secretKey: 'test_sk_x', clientKey: 'test_ck_x', clock: fakeClock({ now: NOW }), fetch: fetchImpl });
    const rawFs = harness({ rawQuery: (ref) => realGateway.rawQuery!(ref) });
    // 가짜 gateway를 끼운 harness 대신 실제 gateway를 그대로 주입한다
    const store = memoryStore(defaultPayment());
    const tools: any = new PaymentTools({
      store,
      gateways: { of: (pg: string) => (pg === 'TOSS' ? realGateway : undefined) },
      guards: {
        of: () => ({
          circuitClosed: () => true,
          admitsQuery: () => true,
          tryTakeToken: () => true,
          run: async (action: () => Promise<unknown>) => action(),
          refundTokens: () => undefined,
        }),
      },
      clock: fakeClock({ now: NOW }),
    } as never);
    const bad = await tools.getPgLookup({ orderId: ORDER_ID });
    expect(bad.lookup.outcome).toBe('UNAVAILABLE');
    expect(bad.lookup).not.toHaveProperty('raw');
    expect(JSON.stringify(bad)).not.toContain('비밀이 담긴');
    expect(rawFs).toBeDefined();
  });

  test('P-T80 ② 어댑터·rawQuery가 없거나 차단기가 열리면 UNAVAILABLE·CIRCUIT_OPEN이고 gateway를 부르지 않는다', async () => {
    for (const [what, gateways, guards, want] of [
      ['어댑터 없음', { of: () => undefined }, { of: () => undefined }, 'UNAVAILABLE'],
      ['rawQuery 없는 어댑터', { of: () => ({ pg: 'TOSS', capabilities: () => ({}), query: async () => ({ kind: 'UNKNOWN' }) }) }, { of: () => ({ circuitClosed: () => true, admitsQuery: () => true, run: async (a: () => Promise<unknown>) => a() }) }, 'UNAVAILABLE'],
      ['차단기 열림', { of: () => ({ pg: 'TOSS', rawQuery: async () => rawFound() }) }, { of: () => ({ circuitClosed: () => false, admitsQuery: () => false, run: async () => { throw new Error('부르면 안 된다'); } }) }, 'CIRCUIT_OPEN'],
    ] as const) {
      const store = memoryStore(defaultPayment());
      const tools: any = new PaymentTools({
        store,
        gateways,
        guards,
        clock: fakeClock({ now: NOW }),
      } as never);
      const out = await tools.getPgLookup({ orderId: ORDER_ID });
      expect({ what, outcome: out.lookup.outcome }).toEqual({ what, outcome: want });
      expect(out.lookup, what).not.toHaveProperty('raw');
    }
    const open = harness({ guardClosed: true });
    const out = await open.tools.getPgLookup({ orderId: ORDER_ID });
    expect(out.lookup.outcome).toBe('CIRCUIT_OPEN');
    expect(open.calls.rawQuery).toEqual([]);
  });
});

describe('P-T80 ⑦ 환불 재전송 payment 사전 확인', () => {
  test('P-T80 ⑦ 유효 행은 24시간 정각에도 eligible:true이고 정규화 사실을 준다', async () => {
    const f = harness({
      cancels: [cancelRow({ createdAtMs: NOW - DAY, expectedBalance: 40_000 })],
      rawQuery: async () => rawFound({ successfulAmounts: [10_000], balanceAmount: 40_000 }),
    });
    const out = await f.tools.refundResendCheck(resendInput({ amount: 8_000 }));
    expect(out).toMatchObject({
      eligible: true,
      paymentId: PAYMENT_ID,
      orderId: ORDER_ID,
      cancellationId: CANCELLATION,
      attempt: 0,
      amount: 8_000,
      cancelSummary: { known: true, successfulAmounts: [10_000], pending: false },
    });
    expect(out).not.toHaveProperty('code');
    expect(f.calls.rawQuery).toHaveLength(1);
    expect(f.calls.cancel).toEqual([]);
    // 시도 번호 1은 -a1 멱등키 행과 맞춘다
    const attempt1 = harness({
      cancels: [cancelRow({ attempt: 1, createdAtMs: NOW - DAY, expectedBalance: 40_000 })],
      rawQuery: async () => rawFound({ successfulAmounts: [10_000], balanceAmount: 40_000 }),
    });
    expect(await attempt1.tools.refundResendCheck(resendInput({ attempt: 1 }))).toMatchObject({ eligible: true, attempt: 1 });

    // 결제 상태 APPROVED(누적 취소 0원)도 PARTIAL_CANCELED와 함께 허용한다
    const approved = harness({
      payment: defaultPayment({ status: 'APPROVED', cancelledAmount: 0, amount: 50_000 }),
      cancels: [cancelRow({ createdAtMs: NOW - DAY, expectedBalance: 50_000 })],
      rawQuery: async () => rawFound({ status: 'APPROVED', successfulAmounts: [], balanceAmount: 50_000, totalAmount: 50_000 }),
    });
    const approvedOut = await approved.tools.refundResendCheck(resendInput({ amount: 8_000 }));
    expect(approvedOut).toMatchObject({
      eligible: true,
      paymentId: PAYMENT_ID,
      orderId: ORDER_ID,
      cancellationId: CANCELLATION,
      attempt: 0,
      amount: 8_000,
      cancelSummary: { known: true, successfulAmounts: [], pending: false },
    });
    expect(approvedOut).not.toHaveProperty('code');
    expect(approved.calls.cancel).toEqual([]);
  });

  const rejectedCases: { name: string; code: string; setup: () => ReturnType<typeof harness> }[] = [
    { name: '24시간 − 1ms', code: 'CANCEL_TOO_RECENT', setup: () => harness({ cancels: [cancelRow({ createdAtMs: NOW - DAY + 1 })] }) },
    { name: '대상 행 FAILED', code: 'CANCEL_STATUS', setup: () => harness({ cancels: [cancelRow({ status: 'FAILED' })] }) },
    { name: '대상 행 CANCEL_PENDING', code: 'CANCEL_STATUS', setup: () => harness({ cancels: [cancelRow({ status: 'CANCEL_PENDING' })] }) },
    { name: '대상 행 CANCELED', code: 'CANCEL_STATUS', setup: () => harness({ cancels: [cancelRow({ status: 'CANCELED' })] }) },
    { name: '행 금액 불일치', code: 'CANCEL_AMOUNT_MISMATCH', setup: () => harness({ cancels: [cancelRow({ amount: 7_000 })] }) },
    { name: '결제 FAILED', code: 'PAYMENT_STATE', setup: () => harness({ payment: defaultPayment({ status: 'FAILED' }) }) },
    { name: '결제 UNKNOWN', code: 'PAYMENT_STATE', setup: () => harness({ payment: defaultPayment({ status: 'UNKNOWN' }) }) },
    { name: '결제 CANCELED', code: 'PAYMENT_STATE', setup: () => harness({ payment: defaultPayment({ status: 'CANCELED' }) }) },
    { name: '가상계좌 입금 결제', code: 'VIRTUAL_ACCOUNT_PAID', setup: () => harness({ payment: defaultPayment({ virtualAccountPaid: true }) }) },
    {
      name: '같은 사슬 다른 시도 행',
      code: 'CANCEL_CHAIN_BUSY',
      setup: () => harness({ cancels: [cancelRow(), cancelRow({ attempt: 1, status: 'FAILED', idemKey: idemKeyOf(CANCELLATION, 1) })] }),
    },
    {
      name: '같은 사슬 CANCELED 행',
      code: 'CANCEL_CHAIN_BUSY',
      setup: () => harness({ cancels: [cancelRow(), cancelRow({ attempt: 1, status: 'CANCELED', idemKey: idemKeyOf(CANCELLATION, 1) })] }),
    },
    {
      name: '다른 진행 중 행(REQUESTED)',
      code: 'CANCEL_IN_PROGRESS',
      setup: () => harness({ cancels: [cancelRow(), cancelRow({ cancellationId: OTHER_CANCELLATION, idemKey: idemKeyOf(OTHER_CANCELLATION, 0), status: 'REQUESTED' })] }),
    },
    {
      name: '다른 진행 중 행(CANCEL_PENDING)',
      code: 'CANCEL_IN_PROGRESS',
      setup: () => harness({ cancels: [cancelRow(), cancelRow({ cancellationId: OTHER_CANCELLATION, idemKey: idemKeyOf(OTHER_CANCELLATION, 0), status: 'CANCEL_PENDING' })] }),
    },
    { name: '기대 잔액 불일치', code: 'EXPECTED_BALANCE_MISMATCH', setup: () => harness({ cancels: [cancelRow({ expectedBalance: 39_999 })] }) },
    { name: '결제 없음', code: 'PAYMENT_NOT_FOUND', setup: () => harness({ payment: undefined, cancels: [] }) },
    { name: '취소 행 없음', code: 'CANCEL_ROW_MISSING', setup: () => harness({ cancels: [] }) },
    { name: '결제사 NOT_FOUND', code: 'PG_NOT_FOUND', setup: () => harness({ rawQuery: async () => ({ outcome: 'NOT_FOUND', cancelSummary: { known: false, successfulAmounts: [], pending: true } }) }) },
    { name: '결제사 UNAVAILABLE', code: 'PG_UNAVAILABLE', setup: () => harness({ rawQuery: async () => ({ outcome: 'UNAVAILABLE', cancelSummary: { known: false, successfulAmounts: [], pending: true } }) }) },
    { name: '결제사 차단기 열림', code: 'PG_CIRCUIT_OPEN', setup: () => harness({ guardClosed: true }) },
    { name: '결제사 취소 요약 모름', code: 'PG_CANCEL_UNKNOWN', setup: () => harness({ rawQuery: async () => rawFound({ known: false, pending: true }) }) },
    { name: '결제사 취소 pending', code: 'PG_CANCEL_PENDING', setup: () => harness({ rawQuery: async () => rawFound({ pending: true }) }) },
    { name: '결제사 성공 합 불일치', code: 'PG_CANCEL_SUM_MISMATCH', setup: () => harness({ rawQuery: async () => rawFound({ successfulAmounts: [9_000], balanceAmount: 41_000 }) }) },
    { name: '결제사 잔액 불일치', code: 'PG_BALANCE_MISMATCH', setup: () => harness({ rawQuery: async () => rawFound({ successfulAmounts: [10_000], balanceAmount: 39_999 }) }) },
    { name: '결제사 주문 참조 불일치', code: 'PG_REF_MISMATCH', setup: () => harness({ rawQuery: async () => rawFound({ orderId: '0195f3a0-0000-7000-8000-00000000b999', successfulAmounts: [10_000], balanceAmount: 40_000 }) }) },
    { name: '결제사 결제 참조 불일치', code: 'PG_REF_MISMATCH', setup: () => harness({ rawQuery: async () => rawFound({ paymentKey: 'tpk_other_ref', successfulAmounts: [10_000], balanceAmount: 40_000 }) }) },
  ];

  test.each(rejectedCases)('P-T80 ⑦ $name 이면 eligible:false와 $code다', async ({ code, setup }) => {
    const f = setup();
    const out = await f.tools.refundResendCheck(resendInput({ attempt: 0, amount: 8_000 }));
    expect(out.eligible).toBe(false);
    expect(out.code).toBe(code);
    expect(f.calls.cancel).toEqual([]);
  });
});

describe('BX-T16 매표소 환불 재전송 사전 확인(ADR-0690)', () => {
  const check = (cancels: CancelRow[], attempt = 0) => harness({ cancels }).tools.refundResendCheck(resendInput({ domain: 'WALKUP', attempt }));
  const refused = (over: Partial<CancelRow> = {}) => cancelRow({ status: 'FAILED', createdAtMs: NOW, ...over });

  test('BX-T16 ⑨ 결제사가 거절한 취소는 기다리지 않고 다시 보낼 수 있다. 앞 시도도 모두 거절이어야 한다', async () => {
    expect(await check([refused()])).toMatchObject({ eligible: true, attempt: 0 });
    expect(await check([refused(), refused({ attempt: 1 })], 1)).toMatchObject({ eligible: true, attempt: 1 });
  });

  test.each([
    { name: '아직 결과를 모르는 취소', cancels: [cancelRow()], code: 'CANCEL_STATUS' },
    { name: '나간 취소', cancels: [cancelRow({ status: 'CANCELED' })], code: 'CANCEL_STATUS' },
    { name: '다른 환급이 닫은 취소', cancels: [refused({ failReason: 'SUPERSEDED' })], code: 'CANCEL_STATUS' },
    { name: '더 뒤 시도가 있는 취소', cancels: [refused(), refused({ attempt: 1 })], code: 'CANCEL_CHAIN_BUSY' },
  ])('BX-T16 ⑩ 다시 보내지 않는다($code): $name', async ({ cancels, code }) => {
    expect(await check(cancels)).toMatchObject({ eligible: false, code });
  });
});

describe('P-T80 ⑩ 원장 정리 payment 사전 확인', () => {
  const ledgerBase = (over: { payment?: Partial<PaymentRow>; cancels?: CancelRow[]; raw?: Parameters<typeof rawFound>[0]; guardClosed?: boolean } = {}) =>
    harness({
      payment: defaultPayment({ status: 'APPROVED', cancelledAmount: 10_000, amount: 50_000, ...(over.payment ?? {}) }),
      cancels: over.cancels ?? [cancelRow({ attempt: 1, amount: 8_000, status: 'FAILED', expectedBalance: 40_000 })],
      rawQuery: async () => rawFound({ status: 'APPROVED', successfulAmounts: [18_000], balanceAmount: 32_000, ...(over.raw ?? {}) }),
      ...(over.guardClosed ? { guardClosed: true } : {}),
    });

  test('P-T80 ⑩ 대상 행이 REQUESTED·CANCEL_PENDING·FAILED이고 결제사 확인 차이 안이면 eligible:true이며 가상계좌 입금도 통과하고 명시한 시도 행만 고른다', async () => {
    for (const status of ['REQUESTED', 'CANCEL_PENDING', 'FAILED'] as const) {
      const f = ledgerBase({ cancels: [cancelRow({ attempt: 1, amount: 8_000, status })] });
      const out = await f.tools.ledgerCorrectionCheck(correctionInput());
      expect({ status, eligible: out.eligible, code: out.code }).toEqual({ status, eligible: true, code: undefined });
    }
    const va = ledgerBase({ payment: { virtualAccountPaid: true } });
    expect(await va.tools.ledgerCorrectionCheck(correctionInput())).toMatchObject({ eligible: true });

    // 같은 결제에 행 둘: 시도 1을 고른다
    const twoRows = ledgerBase({
      cancels: [
        cancelRow({ attempt: 0, amount: 5_000, status: 'FAILED', idemKey: idemKeyOf(CANCELLATION, 0) }),
        cancelRow({ attempt: 1, amount: 8_000, status: 'FAILED', idemKey: idemKeyOf(CANCELLATION, 1) }),
      ],
      raw: { successfulAmounts: [18_000], balanceAmount: 32_000 },
    });
    expect(await twoRows.tools.ledgerCorrectionCheck(correctionInput({ attempt: 1, amount: 8_000 }))).toMatchObject({ eligible: true, attempt: 1, amount: 8_000 });
    const wrongAmount = await twoRows.tools.ledgerCorrectionCheck(correctionInput({ attempt: 1, amount: 5_000 }));
    expect(wrongAmount).toMatchObject({ eligible: false, code: 'CANCEL_AMOUNT_MISMATCH' });
  });

  const ledgerRejected: { name: string; code: string; setup: () => ReturnType<typeof ledgerBase> }[] = [
    { name: '원장=결제사 합', code: 'LEDGER_ALREADY_MATCHES', setup: () => ledgerBase({ raw: { successfulAmounts: [10_000], balanceAmount: 40_000 } }) },
    { name: '결제사 합<원장', code: 'PG_BELOW_LEDGER', setup: () => ledgerBase({ raw: { successfulAmounts: [9_000], balanceAmount: 41_000 } }) },
    { name: '원장+행 금액>결제사 합', code: 'GAP_TOO_SMALL', setup: () => ledgerBase({ raw: { successfulAmounts: [15_000], balanceAmount: 35_000 } }) },
    {
      name: '행 금액>남은 금액',
      code: 'ROW_EXCEEDS_REMAINING',
      setup: () =>
        ledgerBase({
          payment: { amount: 50_000, cancelledAmount: 46_000 },
          cancels: [cancelRow({ attempt: 1, amount: 8_000, status: 'FAILED' })],
          raw: { totalAmount: 50_000, successfulAmounts: [54_000], balanceAmount: -4_000 },
        }),
    },
    { name: '대상 행 CANCELED', code: 'CANCEL_ALREADY_CANCELED', setup: () => ledgerBase({ cancels: [cancelRow({ attempt: 1, amount: 8_000, status: 'CANCELED' })] }) },
    {
      name: '같은 사슬 CANCELED',
      code: 'CANCEL_CHAIN_BUSY',
      setup: () => ledgerBase({ cancels: [cancelRow({ attempt: 1, amount: 8_000, status: 'FAILED' }), cancelRow({ attempt: 0, amount: 8_000, status: 'CANCELED', idemKey: idemKeyOf(CANCELLATION, 0) })] }),
    },
    {
      name: '다른 진행 중 행',
      code: 'CANCEL_IN_PROGRESS',
      setup: () => ledgerBase({ cancels: [cancelRow({ attempt: 1, amount: 8_000, status: 'FAILED' }), cancelRow({ cancellationId: OTHER_CANCELLATION, idemKey: idemKeyOf(OTHER_CANCELLATION, 0), status: 'REQUESTED' })] }),
    },
    { name: '행 금액 불일치', code: 'CANCEL_AMOUNT_MISMATCH', setup: () => ledgerBase({ cancels: [cancelRow({ attempt: 1, amount: 7_000, status: 'FAILED' })] }) },
    { name: '결제 CANCELED', code: 'PAYMENT_STATE', setup: () => ledgerBase({ payment: { status: 'CANCELED' } }) },
    { name: '결제 FAILED', code: 'PAYMENT_STATE', setup: () => ledgerBase({ payment: { status: 'FAILED' } }) },
    { name: '결제 없음', code: 'PAYMENT_NOT_FOUND', setup: () => harness({ payment: undefined, cancels: [] }) },
    { name: '행 없음', code: 'CANCEL_ROW_MISSING', setup: () => ledgerBase({ cancels: [] }) },
    { name: '결제사 NOT_FOUND', code: 'PG_NOT_FOUND', setup: () => { const f = ledgerBase(); return f; } },
    { name: '결제사 UNAVAILABLE', code: 'PG_UNAVAILABLE', setup: () => ledgerBase({ raw: { known: false, pending: true } }) },
    { name: '결제사 차단기 열림', code: 'PG_CIRCUIT_OPEN', setup: () => ledgerBase({ guardClosed: true }) },
    { name: '결제사 known 거짓', code: 'PG_CANCEL_UNKNOWN', setup: () => ledgerBase({ raw: { known: false, pending: true } }) },
    { name: '결제사 pending 참', code: 'PG_CANCEL_PENDING', setup: () => ledgerBase({ raw: { pending: true } }) },
    { name: '결제사 잔액 불일치', code: 'PG_BALANCE_MISMATCH', setup: () => ledgerBase({ raw: { balanceAmount: 31_999 } }) },
    { name: '결제사 주문 참조 불일치', code: 'PG_REF_MISMATCH', setup: () => ledgerBase({ raw: { orderId: '0195f3a0-0000-7000-8000-00000000b999' } }) },
    { name: '결제사 결제 참조 불일치', code: 'PG_REF_MISMATCH', setup: () => ledgerBase({ raw: { paymentKey: 'tpk_other_ref' } }) },
  ];

  test.each(ledgerRejected)('P-T80 ⑩ $name 이면 eligible:false와 $code다', async ({ code, setup }) => {
    const f = setup();
    // NOT_FOUND·UNAVAILABLE은 fake를 따로 바꾼다
    let out: any;
    if (code === 'PG_NOT_FOUND') {
      const nf = harness({
        payment: defaultPayment({ status: 'APPROVED', cancelledAmount: 10_000, amount: 50_000 }),
        cancels: [cancelRow({ attempt: 1, amount: 8_000, status: 'FAILED' })],
        rawQuery: async () => ({ outcome: 'NOT_FOUND', cancelSummary: { known: false, successfulAmounts: [], pending: true } }),
      });
      out = await nf.tools.ledgerCorrectionCheck(correctionInput());
    } else if (code === 'PG_UNAVAILABLE') {
      const un = harness({
        payment: defaultPayment({ status: 'APPROVED', cancelledAmount: 10_000, amount: 50_000 }),
        cancels: [cancelRow({ attempt: 1, amount: 8_000, status: 'FAILED' })],
        rawQuery: async () => ({ outcome: 'UNAVAILABLE', cancelSummary: { known: false, successfulAmounts: [], pending: true } }),
      });
      out = await un.tools.ledgerCorrectionCheck(correctionInput());
    } else {
      out = await f.tools.ledgerCorrectionCheck(correctionInput());
    }
    expect(out.eligible).toBe(false);
    expect(out.code).toBe(code);
    expect(f.calls.cancel).toEqual([]);
  });
});

describe('P-T80 ⑪ payment 원장 보정 실행과 ops 승인 사실 대조', () => {
  const validSetup = (over: { verifier?: unknown; raw?: Parameters<typeof rawFound>[0]; payment?: Partial<PaymentRow>; cancels?: CancelRow[]; forceAttemptConflict?: boolean; forceApprovalConflict?: CorrectionRow | null } = {}) => {
    const facts = correctionFacts();
    const verifier: any = over.verifier ?? { calls: [] as string[], verify: async (id: string) => (id === APPROVAL ? facts : undefined) };
    const f = harness({
      payment: defaultPayment({ status: 'PARTIAL_CANCELED', cancelledAmount: 10_000, amount: 50_000, ...(over.payment ?? {}) }),
      cancels: over.cancels ?? [cancelRow({ attempt: 1, amount: 8_000, status: 'FAILED', expectedBalance: 40_000 })],
      rawQuery: async () => rawFound({ status: 'PARTIAL_CANCELED', successfulAmounts: [18_000], balanceAmount: 32_000, ...(over.raw ?? {}) }),
      verifier,
    });
    if (over.forceAttemptConflict) f.store.forceAttemptConflict = true;
    if (over.forceApprovalConflict !== undefined) f.store.forceApprovalConflict = over.forceApprovalConflict;
    return { ...f, facts, verifier };
  };
  const correctionRequest = { approvalId: APPROVAL, domain: 'TICKET', targetId: CANCELLATION, orderId: ORDER_ID, cancellationId: CANCELLATION, attempt: 1, amount: 8_000 };

  test('P-T80 ⑪ HttpPaymentOpsApprovalVerifier는 3초 한도로 내부 경로를 읽고 404는 undefined, 5xx·모양 위반·연결 실패는 503이다', async () => {
    const timeouts: number[] = [];
    const calls: { url: string; method: string; token: string | null }[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
      timeouts.push(ms);
      return new AbortController().signal;
    });
    const facts = correctionFacts();
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const verifier = (reply: () => Response | Promise<Response>) =>
      new HttpPaymentOpsApprovalVerifier('http://ops-svc:8080', 'internal-token', async (input, init) => {
        const req = new Request(input, init);
        calls.push({ url: req.url, method: req.method, token: req.headers.get('x-peaket-internal-token') });
        return reply();
      });
    const v = verifier(() => json(200, facts));
    await expect(v.verify(APPROVAL)).resolves.toEqual(facts);
    expect(calls).toEqual([{ url: `http://ops-svc:8080/internal/v1/payment-ops-actions/${APPROVAL}`, method: 'GET', token: 'internal-token' }]);
    expect(timeouts).toEqual([3000]);
    await expect(verifier(() => json(404, { type: 'not-found' })).verify(APPROVAL)).resolves.toBeUndefined();
    await expect(verifier(() => json(500, {})).verify(APPROVAL)).rejects.toMatchObject({ status: 503 });
    await expect(verifier(() => json(200, { approvalId: APPROVAL, kind: 'PAYMENT_LEDGER_CORRECTION' })).verify(APPROVAL)).rejects.toMatchObject({ status: 503 });
    await expect(verifier(() => json(200, { ...facts, action: 'REFUND_RESEND' })).verify(APPROVAL)).rejects.toMatchObject({ status: 503 });
    await expect(verifier(() => new Response('not json', { status: 200 })).verify(APPROVAL)).rejects.toMatchObject({ status: 503 });
    await expect(verifier(() => Promise.reject(new TypeError('fetch failed'))).verify(APPROVAL)).rejects.toMatchObject({ status: 503 });
  });

  test('P-T80 ⑪ 승인 사실이 맞으면 한 번만 원장을 고치고 같은 승인 재호출은 저장 결과를 돌려주며 결제사 취소는 부르지 않는다', async () => {
    const f = validSetup();
    const out = await f.tools.recordLedgerCorrection(correctionRequest as never);
    expect(out).toMatchObject({
      outcome: 'RECORDED',
      approvalId: APPROVAL,
      paymentId: PAYMENT_ID,
      orderId: ORDER_ID,
      cancellationId: CANCELLATION,
      attempt: 1,
      targetId: CANCELLATION,
      amount: 8_000,
      paymentStatus: 'PARTIAL_CANCELED',
      cancelledAmount: 18_000,
      rowStatus: 'CANCELED',
    });
    expect(out.recordedAt).toBe(new Date(NOW).toISOString());
    expect(f.store.cancelRows.find((r) => r.attempt === 1)).toMatchObject({ status: 'CANCELED', failReason: null, canceledAtMs: NOW });
    expect(f.store.payments.get(PAYMENT_ID)).toMatchObject({ cancelledAmount: 18_000, status: 'PARTIAL_CANCELED' });
    expect(f.store.corrections.size).toBe(1);
    expect(f.store.corrections.get(APPROVAL)).toMatchObject({ approvalId: APPROVAL, domain: 'TICKET', targetId: CANCELLATION, orderId: ORDER_ID, paymentId: PAYMENT_ID, cancellationId: CANCELLATION, attempt: 1, amount: 8_000, pg: 'TOSS' });
    const writesAfter = f.store.writes;
    const rawCallsAfter = f.calls.rawQuery.length;
    expect(f.calls.cancel).toEqual([]);
    const storedSnapshot = () => JSON.stringify({ writes: f.store.writes, payment: f.store.payments.get(PAYMENT_ID), rows: f.store.cancelRows, corrections: [...f.store.corrections.entries()] });
    const beforeReplay = storedSnapshot();

    const again = await f.tools.recordLedgerCorrection(correctionRequest as never);
    expect(again).toEqual(out);
    expect(f.store.writes).toBe(writesAfter);
    expect(f.store.payments.get(PAYMENT_ID)).toMatchObject({ cancelledAmount: 18_000 });
    expect(f.store.corrections.size).toBe(1);
    expect(storedSnapshot()).toBe(beforeReplay);
    expect(f.calls.cancel).toEqual([]);
    expect(f.calls.rawQuery.length).toBeGreaterThanOrEqual(rawCallsAfter);
  });

  test('P-T80 ⑪ 누적액이 결제 금액에 닿으면 상태를 CANCELED로 바꾼다', async () => {
    const f = validSetup({
      payment: { amount: 50_000, cancelledAmount: 42_000 },
      cancels: [cancelRow({ attempt: 1, amount: 8_000, status: 'FAILED', expectedBalance: 8_000 })],
      raw: { successfulAmounts: [50_000], balanceAmount: 0 },
    });
    const out = await f.tools.recordLedgerCorrection(correctionRequest as never);
    expect(out).toMatchObject({ outcome: 'RECORDED', cancelledAmount: 50_000, paymentStatus: 'CANCELED' });
    expect(f.store.payments.get(PAYMENT_ID)).toMatchObject({ cancelledAmount: 50_000, status: 'CANCELED' });
  });

  test('P-T80 ⑪ 승인 사실 없음·종류/동작/상태/정족수/승인자/대상/금액/시도 불일치는 409이고 확인기 장애는 503이며 저장 변화가 0이다', async () => {
    const cases: { name: string; want: number; slug?: string; verifier: unknown }[] = [
      { name: '없는 승인', want: 409, slug: 'payment-ops-approval-not-found', verifier: { verify: async () => undefined } },
      { name: '다른 종류', want: 409, slug: 'payment-ops-approval-mismatch', verifier: { verify: async () => correctionFacts({ kind: 'PAYMENT_REFUND_RESEND' }) } },
      { name: '다른 동작', want: 409, slug: 'payment-ops-approval-mismatch', verifier: { verify: async () => correctionFacts({ action: 'REFUND_RESEND' }) } },
      { name: '상태가 EXECUTING 아님', want: 409, slug: 'payment-ops-approval-mismatch', verifier: { verify: async () => correctionFacts({ status: 'PENDING_APPROVAL' }) } },
      { name: '정족수 1', want: 409, slug: 'payment-ops-approval-mismatch', verifier: { verify: async () => correctionFacts({ requiredApprovals: 1 }) } },
      { name: '승인자 없음', want: 409, slug: 'payment-ops-approval-mismatch', verifier: { verify: async () => correctionFacts({ approvals: [], approvedBy: null }) } },
      { name: '요청자=승인자', want: 409, slug: 'payment-ops-approval-mismatch', verifier: { verify: async () => correctionFacts({ requestedBy: REQUESTER, approvals: [REQUESTER], approvedBy: REQUESTER }) } },
      { name: '도메인 불일치', want: 409, slug: 'payment-ops-approval-mismatch', verifier: { verify: async () => correctionFacts({ domain: 'GOODS' }) } },
      { name: '대상 불일치', want: 409, slug: 'payment-ops-approval-mismatch', verifier: { verify: async () => correctionFacts({ targetId: OTHER_CANCELLATION }) } },
      { name: '주문 불일치', want: 409, slug: 'payment-ops-approval-mismatch', verifier: { verify: async () => correctionFacts({ orderId: '0195f3a0-0000-7000-8000-00000000b999' }) } },
      { name: '취소 ID 불일치', want: 409, slug: 'payment-ops-approval-mismatch', verifier: { verify: async () => correctionFacts({ cancellationId: OTHER_CANCELLATION }) } },
      { name: '시도 불일치', want: 409, slug: 'payment-ops-approval-mismatch', verifier: { verify: async () => correctionFacts({ attempt: 2 }) } },
      { name: '금액 불일치', want: 409, slug: 'payment-ops-approval-mismatch', verifier: { verify: async () => correctionFacts({ amount: 7_999 }) } },
      { name: '확인기 오류', want: 503, verifier: { verify: async () => { throw new Error('ops가 답하지 않는다'); } } },
    ];
    for (const c of cases) {
      const f = validSetup({ verifier: c.verifier });
      const before = { writes: f.store.writes, payment: { ...f.store.payments.get(PAYMENT_ID)! }, rows: f.store.cancelRows.map((r) => ({ ...r })), corrections: f.store.corrections.size };
      let error: unknown;
      try {
        await f.tools.recordLedgerCorrection(correctionRequest as never);
      } catch (e) {
        error = e;
      }
      expect(error, c.name).toBeDefined();
      expect((error as { status?: number }).status, c.name).toBe(c.want);
      if (c.slug) expect(String((error as { type?: string }).type ?? (error as { type?: string }).type), c.name).toContain(c.slug);
      expect({ name: c.name, writes: f.store.writes, payment: f.store.payments.get(PAYMENT_ID), rows: f.store.cancelRows, corrections: f.store.corrections.size }, c.name).toEqual({ name: c.name, ...before });
      expect(f.calls.cancel, c.name).toEqual([]);
    }
  });

  test('P-T80 ⑪ 같은 승인 ID 다른 금액·이미 CANCELED인 행·중복 차감·경합은 409이고 원장이 두 번 늘지 않는다', async () => {
    const f = validSetup();
    await f.tools.recordLedgerCorrection(correctionRequest as never);
    const writes = f.store.writes;
    const snapshot = () => JSON.stringify({ writes: f.store.writes, payment: f.store.payments.get(PAYMENT_ID), rows: f.store.cancelRows, corrections: [...f.store.corrections.entries()] });
    const afterFirst = snapshot();
    // 승인 사실은 요청 금액 7,999와 맞추고, 저장한 payment_ops_correction 행(금액 8,000)과의 대조에서 409가 나게 한다
    f.verifier.verify = async (id: string) => (id === APPROVAL ? correctionFacts({ amount: 7_999 }) : undefined);
    await expect(f.tools.recordLedgerCorrection({ ...correctionRequest, amount: 7_999 } as never)).rejects.toMatchObject({ status: 409, type: expect.stringContaining('payment-ops-correction-conflict') });
    expect(f.store.writes).toBe(writes);
    expect(f.store.payments.get(PAYMENT_ID)).toMatchObject({ cancelledAmount: 18_000 });
    expect(snapshot()).toBe(afterFirst);

    // 같은 승인 ID 경합(APPROVAL_CONFLICT): 같은 필드면 저장 결과를 그대로 돌려주고 쓰지 않는다
    const storedResult = {
      outcome: 'RECORDED',
      approvalId: APPROVAL,
      paymentId: PAYMENT_ID,
      orderId: ORDER_ID,
      cancellationId: CANCELLATION,
      attempt: 1,
      targetId: CANCELLATION,
      amount: 8_000,
      paymentStatus: 'PARTIAL_CANCELED',
      cancelledAmount: 18_000,
      rowStatus: 'CANCELED',
      recordedAt: new Date(NOW).toISOString(),
    };
    const storedCorrection: CorrectionRow = {
      approvalId: APPROVAL,
      domain: 'TICKET',
      targetId: CANCELLATION,
      orderId: ORDER_ID,
      paymentId: PAYMENT_ID,
      cancellationId: CANCELLATION,
      attempt: 1,
      amount: 8_000,
      pg: 'TOSS',
      result: storedResult,
      createdAtMs: NOW,
      correctedAtMs: NOW,
    };
    const raceSame = validSetup({ forceApprovalConflict: storedCorrection });
    const sameOut = await raceSame.tools.recordLedgerCorrection(correctionRequest as never);
    expect(sameOut).toEqual(storedResult);
    expect(raceSame.store.writes).toBe(0);
    expect(raceSame.store.corrections.size).toBe(0);
    expect(raceSame.store.payments.get(PAYMENT_ID)).toMatchObject({ cancelledAmount: 10_000 });
    expect(raceSame.store.cancelRows.find((r) => r.attempt === 1)).toMatchObject({ status: 'FAILED' });
    expect(raceSame.calls.cancel).toEqual([]);

    // 같은 승인 ID 경합에서 필드가 다르면 409 payment-ops-correction-conflict이고 쓰지 않는다
    const conflictRow: CorrectionRow = { ...storedCorrection, amount: 7_999, result: { ...storedResult, amount: 7_999 } };
    const raceDifferent = validSetup({ forceApprovalConflict: conflictRow });
    await expect(raceDifferent.tools.recordLedgerCorrection(correctionRequest as never)).rejects.toMatchObject({ status: 409, type: expect.stringContaining('payment-ops-correction-conflict') });
    expect(raceDifferent.store.writes).toBe(0);
    expect(raceDifferent.store.corrections.size).toBe(0);
    expect(raceDifferent.store.payments.get(PAYMENT_ID)).toMatchObject({ cancelledAmount: 10_000 });
    expect(raceDifferent.store.cancelRows.find((r) => r.attempt === 1)).toMatchObject({ status: 'FAILED' });
    expect(raceDifferent.calls.cancel).toEqual([]);

    // 다른 승인 ID로 이미 CANCELED인 행을 또 보정
    const otherFacts = { ...correctionFacts({ approvalId: '0195f3a0-0000-7000-8000-00000000e002' }) };
    const second = validSetup({
      verifier: { verify: async () => otherFacts },
      cancels: [cancelRow({ attempt: 1, amount: 8_000, status: 'CANCELED', canceledAtMs: NOW - 1 })],
    });
    await expect(second.tools.recordLedgerCorrection({ ...correctionRequest, approvalId: otherFacts.approvalId } as never)).rejects.toMatchObject({ status: 409 });
    expect(second.store.payments.get(PAYMENT_ID)).toMatchObject({ cancelledAmount: 10_000 });
    expect(second.store.writes).toBe(0);

    // 유일 제약 경합(같은 (결제, 취소 ID, 시도)에 다른 보정 행)
    const raceFacts = { ...correctionFacts({ approvalId: '0195f3a0-0000-7000-8000-00000000e003' }) };
    const race = validSetup({ verifier: { verify: async () => raceFacts }, forceAttemptConflict: true });
    await expect(race.tools.recordLedgerCorrection({ ...correctionRequest, approvalId: raceFacts.approvalId } as never)).rejects.toMatchObject({ status: 409, type: expect.stringContaining('payment-ops-already-recorded') });
    expect(race.store.writes).toBe(0);
    expect(race.store.payments.get(PAYMENT_ID)).toMatchObject({ cancelledAmount: 10_000 });

    // 사전 확인 실패(결제사 pending)는 422 payment-ops-precheck-failed
    const pending = validSetup({ raw: { pending: true } });
    await expect(pending.tools.recordLedgerCorrection(correctionRequest as never)).rejects.toMatchObject({ status: 422, type: expect.stringContaining('payment-ops-precheck-failed') });
    expect(pending.store.writes).toBe(0);
  });
});

describe('P-T80 ⑯ payment 쪽 사전 확인·결과·로그에 원문과 개인정보가 남지 않는다', () => {
  test('P-T80 ⑯ 결제사 원문의 카드·전화·메일·계좌·비밀 값이 조회 원문 가림 밖으로 새지 않고 정규화 결과·로그에도 없다', async () => {
    const PII = {
      card: { number: '4330-9999-8888-7777', holderName: '홍길동' },
      customerPhone: '010-5555-6666',
      buyerEmail: 'pii-buyer@example.com',
      refundReceiveAccount: { bank: '88', accountNumber: '110-999-888888', holderName: '김계좌' },
      paymentToken: 'tok_secret_value_123',
      buyerName: '홍길동',
    };
    const piiValues = ['4330-9999-8888-7777', '010-5555-6666', 'pii-buyer@example.com', '110-999-888888', 'tok_secret_value_123', '홍길동', '김계좌'];
    const piiRaw = (balanceAmount: number, cancelAmount: number) => ({
      paymentKey: TOSS_REF,
      orderId: ORDER_ID,
      status: 'PARTIAL_CANCELED',
      totalAmount: 50_000,
      balanceAmount,
      cancels: [{ cancelAmount, cancelStatus: 'DONE', cardNumber: '4330-9999-8888-7777' }],
      ...PII,
    });
    const ledgerRaw = piiRaw(32_000, 18_000);
    const f = harness({
      payment: defaultPayment({ status: 'PARTIAL_CANCELED', cancelledAmount: 10_000, amount: 50_000 }),
      cancels: [cancelRow({ attempt: 1, amount: 8_000, status: 'FAILED', expectedBalance: 40_000 })],
      rawQuery: async () => rawFound({ status: 'PARTIAL_CANCELED', raw: ledgerRaw, successfulAmounts: [18_000], balanceAmount: 32_000 }),
      verifier: { verify: async () => correctionFacts() },
    });
    const lookup = await f.tools.getPgLookup({ orderId: ORDER_ID });
    expect(lookup.lookup.raw).toBeDefined();
    expect(lookup.lookup.raw.card).toBe(REDACTED_VALUE);
    expect(lookup.lookup.raw.refundReceiveAccount).toBe(REDACTED_VALUE);
    const lookupJson = JSON.stringify(lookup);
    for (const value of piiValues) expect(lookupJson, value).not.toContain(value);
    for (const key of ['card', 'customerPhone', 'buyerEmail', 'paymentToken', 'buyerName']) {
      expect(lookup.lookup.raw[key], key).toBe(REDACTED_VALUE);
    }

    // 원장 정리 유효 표본: 원장 10,000·FAILED attempt 1 행 8,000·결제사 성공 합 18,000·잔액 32,000
    const correctionCheck = await f.tools.ledgerCorrectionCheck(correctionInput());
    expect(correctionCheck.eligible).toBe(true);
    // 재전송 유효 표본: 원장 10,000·24시간 지난 REQUESTED attempt 0 행 8,000·기대 잔액 40,000·결제사 성공 합 10,000·잔액 40,000
    const resendRaw = piiRaw(40_000, 10_000);
    const resend = harness({
      payment: defaultPayment({ status: 'PARTIAL_CANCELED', cancelledAmount: 10_000, amount: 50_000 }),
      cancels: [cancelRow({ attempt: 0, amount: 8_000, status: 'REQUESTED', expectedBalance: 40_000, createdAtMs: NOW - DAY })],
      rawQuery: async () => rawFound({ status: 'PARTIAL_CANCELED', raw: resendRaw, successfulAmounts: [10_000], balanceAmount: 40_000 }),
    });
    const resendCheck = await resend.tools.refundResendCheck(resendInput());
    expect(resendCheck).toMatchObject({
      eligible: true,
      attempt: 0,
      amount: 8_000,
      cancelSummary: { known: true, successfulAmounts: [10_000], pending: false },
    });
    for (const out of [resendCheck, correctionCheck]) {
      const text = JSON.stringify(out);
      for (const value of piiValues) expect(text, value).not.toContain(value);
      expect(text).not.toContain('"raw"');
    }

    // 실패 결과도 안전한 코드뿐이다
    const failing = harness({
      payment: defaultPayment({ status: 'PARTIAL_CANCELED', cancelledAmount: 10_000, amount: 50_000 }),
      cancels: [cancelRow({ attempt: 1, amount: 8_000, status: 'FAILED' })],
      rawQuery: async () => rawFound({ status: 'PARTIAL_CANCELED', raw: { ...ledgerRaw, cancels: [{ cancelAmount: 18_000, cancelStatus: 'REQUESTED' }] }, pending: true }),
    });
    const refused = await failing.tools.ledgerCorrectionCheck(correctionInput());
    expect(refused).toMatchObject({ eligible: false, code: 'PG_CANCEL_PENDING' });
    for (const value of piiValues) expect(JSON.stringify(refused), value).not.toContain(value);

    // 실행 뒤 보정 결과·저장 결과에도 없다
    const executed = await f.tools.recordLedgerCorrection({
      approvalId: APPROVAL,
      domain: 'TICKET',
      targetId: CANCELLATION,
      orderId: ORDER_ID,
      cancellationId: CANCELLATION,
      attempt: 1,
      amount: 8_000,
    } as never);
    const allLogs = JSON.stringify(f.logs);
    for (const text of [JSON.stringify(executed), JSON.stringify(f.store.corrections.get(APPROVAL)), allLogs]) {
      for (const value of piiValues) expect(text, value).not.toContain(value);
      expect(text).not.toContain('"raw"');
    }
  });
});
