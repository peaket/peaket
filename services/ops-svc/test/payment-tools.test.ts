// P-T80 ③~⑥·⑭·⑮·⑯(ops 몫) 운영 결제 도구 승인 업무 시험(FEAT-payment-ops-tools-2026-12-18, ADR-0477, docs/features/payment.md §4.1, transfer-refund §3.2·§7.2).
// 이 파일이 기대하는 새 공개 이름(구현 담당):
// - `MemoryPaymentOpsStore`(modules/approvals/index.ts): 공개 표 `rows`(approval_request 행, Map<approvalId, 레코드>)·`actions`(payment_ops_action 행, Map<approvalId, 행>)·
//   `votes`(approval_vote 배열). 생성자에 AuditChain을 받아 insert/save의 감사 append를 같은 저장소가 한다.
// - `ApprovalsModuleDeps`의 시험 주입 칸: `paymentOpsStore`·`paymentTools`(payment-svc HTTP 포트 fake)·`refundOps`(purchase/core HTTP 포트 fake).
//   paymentTools 메서드: lookup(query)·refundResendCheck(input)·ledgerCorrectionCheck(input)·ledgerCorrection(input).
//   refundOps 메서드(단일 객체 인자): check(input)·resend(input)·confirm(input) — input에는 domain·targetId·orderId·cancellationId·attempt·amount·approvalId 등이 든다.
//   fake는 precheck/result에 정규화 값 바깥의 raw·개인정보 칸을 섞어 보낼 수 있고, ops는 payment_ops_action.precheck/result에 그런 칸을 저장하지 않는다(ADR-0477 결정 7).
//   refundOps.resend/confirm의 input은 각각 {domain,targetId,approvalId,orderId,cancellationId,attempt,amount},
//   {domain,targetId,approvalId,requestedBy,approvedBy,orderId,cancellationId,attempt,amount} 꼴이다. paymentTools.ledgerCorrection input은
//   {approvalId,domain,targetId,orderId,cancellationId,attempt,amount} 꼴이다. PaymentOpsApprovals.approve의 실행 실패 응답은 200 승인 보기(FAILED)다.
// - HTTP 경로: 공개 POST /v1/ops/payment-tools/refund-resends|ledger-corrections, GET /v1/ops/payment-tools/pg-lookups,
//   내부 GET /internal/v1/payment-ops-actions/{approvalId}. 승인·반려는 공용 /v1/ops/approval-requests/{id}/approvals|rejections.
// 모든 시험은 HTTP inject·메모리 저장소·fakeClock·fetch 없는 짝 fake로 돈다.
import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createService, fakeClock, ProblemError } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { MemoryPaymentOpsStore } from '../src/modules/approvals/index.js';
import { UnavailablePayoutPaymentClient, type ApprovalReauthVerifier } from '../src/modules/payouts/index.js';
import { ReauthUnavailable } from '../src/modules/payouts/domain/ports.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-18T01:00:00.000Z');
const INTERNAL_TOKEN = 'payment-ops-internal-token';
const ORDER_ID = '0195f3a0-0000-7000-8000-00000000b401';
const CANCELLATION = '0195f3a0-0000-7000-8000-00000000c401';
const GOODS_REFUND = '0195f3a0-0000-7000-8000-00000000c411';
const FIRST_REFUND = '0195f3a0-0000-7000-8000-00000000c412';
const PAYMENT_ID = '0195f3a0-0000-7000-8000-00000000a401';
const KEY_A = '11111111-1111-4111-8111-111111111111';
const KEY_B = '22222222-2222-4222-8222-222222222222';
const REASON = '결제사에 안 나간 것이 확인된 환불 재전송입니다';
const PII = {
  card: '4330-9999-8888-7777',
  phone: '010-5555-6666',
  email: 'pii-buyer@example.com',
  accountNumber: '110-999-888888',
  secret: 'secret-token-value-99',
};

function uuidV8(seed: string): string {
  const hex = createHash('sha256').update(seed).digest('hex').slice(0, 32).split('');
  hex[12] = '8';
  hex[16] = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return hex.join('').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

const resendApprovalId = (accountId: string, key: string) => uuidV8(`payment-refund-resend:${accountId}:${key}`);
const correctionApprovalId = (accountId: string, key: string) => uuidV8(`payment-ledger-correction:${accountId}:${key}`);

class FlakyAudit extends MemoryAuditChain {
  failNext = false;
  override async append(input: Parameters<MemoryAuditChain['append']>[0]): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('감사 체인 기록 실패(시험 주입)');
    }
    return super.append(input);
  }
}

class TestReauth implements ApprovalReauthVerifier {
  readonly accountOf = new Map<string, string>();
  unavailable = false;
  factors: string[] = ['password', 'totp', 'passkey'];
  async verify(token: string | undefined, o: { sessionId: string; act: string }) {
    if (this.unavailable) throw new ReauthUnavailable();
    if (o.act !== 'APPROVAL' || token !== 'approval-token') throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
    return { accountId: this.accountOf.get(o.sessionId) ?? '', factors: [...this.factors] };
  }
}

const defaultLookup = (raw: Record<string, unknown> = { orderId: ORDER_ID, status: 'PARTIAL_CANCELED' }) => ({
  payment: { paymentId: PAYMENT_ID, orderId: ORDER_ID, pg: 'TOSS', paymentRef: 'tpk_ops_test_1', amount: 50_000, cancelledAmount: 10_000, status: 'PARTIAL_CANCELED' },
  cancellations: [{ idemKey: `cancel-${CANCELLATION}-a1`, attempt: 1, amount: 8_000, status: 'REQUESTED', expectedBalance: 40_000, failReason: null, createdAt: new Date(NOW - 86_400_000).toISOString(), canceledAt: null }],
  lookup: {
    outcome: 'FOUND',
    statusNormalized: 'PARTIAL_CANCELED',
    totalAmount: 50_000,
    balanceAmount: 40_000,
    cancelSummary: { known: true, successfulAmounts: [10_000], pending: false },
    raw,
    rawTruncated: false,
  },
});

const paymentEligible = (input: any) => ({
  eligible: true,
  paymentId: PAYMENT_ID,
  orderId: input.orderId,
  pg: 'TOSS',
  cancellationId: input.cancellationId,
  attempt: input.attempt,
  amount: input.amount,
  status: 'PARTIAL_CANCELED',
  cancelledAmount: 10_000,
  cancelSummary: { known: true, successfulAmounts: [10_000], pending: false },
});

const domainEligible = (input: any) => ({
  eligible: true,
  targetId: input.targetId,
  orderId: input.orderId,
  amount: input.amount,
  cancellationId: input.cancellationId,
  attempt: input.attempt,
});

const ticketResendResult = (input: any) => ({
  outcome: 'REARMED',
  kind: 'REFUND_RESEND',
  cancellationId: input.cancellationId,
  orderId: input.orderId,
  amount: input.amount,
  paymentAttempt: input.attempt,
  refundAttempt: input.attempt,
  requeuedAt: new Date(NOW).toISOString(),
});
const goodsResendResult = (input: any) => ({
  outcome: 'REARMED',
  kind: 'REFUND_RESEND',
  refundId: input.targetId,
  cancellationId: input.cancellationId,
  orderId: input.orderId,
  amount: input.amount,
  attempt: input.attempt,
  requeuedAt: new Date(NOW).toISOString(),
});
const ledgerRecorded = (input: any) => ({
  outcome: 'RECORDED',
  approvalId: input.approvalId,
  paymentId: PAYMENT_ID,
  orderId: input.orderId,
  cancellationId: input.cancellationId,
  attempt: input.attempt,
  targetId: input.targetId,
  amount: input.amount,
  paymentStatus: 'PARTIAL_CANCELED',
  cancelledAmount: 18_000,
  rowStatus: 'CANCELED',
  recordedAt: new Date(NOW).toISOString(),
});
const domainConfirmResult = (input: any) =>
  input.domain === 'GOODS'
    ? { outcome: 'REFUNDED', kind: 'REFUND_CONFIRM', refundId: input.targetId, cancellationId: input.cancellationId, orderId: input.orderId, amount: input.amount, attempt: input.attempt, itemIds: ['0195f3a0-0000-7000-8000-00000000d401'] }
    : { outcome: 'REFUNDED', kind: 'REFUND_CONFIRM', cancellationId: input.cancellationId, orderId: input.orderId, amount: input.amount, attempt: input.attempt, orderStatus: 'REFUNDED' };

interface FakeCall {
  method: string;
  input: any;
}
type FakeHandler = (input: any) => unknown | Promise<unknown>;
interface FakePaymentTools {
  calls: FakeCall[];
  handlers: Record<string, FakeHandler | undefined>;
  lookupResult: any;
  ledgerStored: Map<string, any>;
  ledgerEffects: number;
  onLedgerCorrection: ((input: any) => Promise<void> | void) | undefined;
  lookup(input: any): Promise<any>;
  refundResendCheck(input: any): Promise<any>;
  ledgerCorrectionCheck(input: any): Promise<any>;
  ledgerCorrection(input: any): Promise<any>;
}
interface FakeRefundOps {
  calls: FakeCall[];
  handlers: Record<string, FakeHandler | undefined>;
  stored: Map<string, any>;
  effects: number;
  onResend: ((input: any, result: any) => Promise<void> | void) | undefined;
  check(input: any): Promise<any>;
  resend(input: any): Promise<any>;
  confirm(input: any): Promise<any>;
}

function fakePaymentTools(sequence: string[]): FakePaymentTools {
  const state: FakePaymentTools = {
    calls: [],
    handlers: {},
    lookupResult: defaultLookup(),
    ledgerStored: new Map<string, any>(),
    ledgerEffects: 0,
    onLedgerCorrection: undefined,
    lookup: async (input: any) => {
      state.calls.push({ method: 'lookup', input });
      sequence.push('payment:lookup');
      if (state.handlers.lookup) return state.handlers.lookup(input);
      return state.lookupResult;
    },
    refundResendCheck: async (input: any) => {
      state.calls.push({ method: 'refundResendCheck', input });
      sequence.push('payment:refundResendCheck');
      if (state.handlers.refundResendCheck) return state.handlers.refundResendCheck(input);
      return paymentEligible(input);
    },
    ledgerCorrectionCheck: async (input: any) => {
      state.calls.push({ method: 'ledgerCorrectionCheck', input });
      sequence.push('payment:ledgerCorrectionCheck');
      if (state.handlers.ledgerCorrectionCheck) return state.handlers.ledgerCorrectionCheck(input);
      return paymentEligible(input);
    },
    ledgerCorrection: async (input: any) => {
      state.calls.push({ method: 'ledgerCorrection', input });
      sequence.push('payment:ledgerCorrection');
      if (state.handlers.ledgerCorrection) return state.handlers.ledgerCorrection(input);
      if (state.ledgerStored.has(input.approvalId)) return state.ledgerStored.get(input.approvalId);
      const result = ledgerRecorded(input);
      state.ledgerStored.set(input.approvalId, result);
      state.ledgerEffects += 1;
      await state.onLedgerCorrection?.(input);
      return result;
    },
  };
  return state;
}

function fakeRefundOps(sequence: string[]): FakeRefundOps {
  const state: FakeRefundOps = {
    calls: [],
    handlers: {},
    stored: new Map<string, any>(),
    effects: 0,
    onResend: undefined,
    check: async (input: any) => {
      state.calls.push({ method: 'check', input });
      sequence.push('domain:check');
      if (state.handlers.check) return state.handlers.check(input);
      return domainEligible(input);
    },
    resend: async (input: any) => {
      state.calls.push({ method: 'resend', input });
      sequence.push('domain:resend');
      if (state.handlers.resend) return state.handlers.resend(input);
      if (state.stored.has(`resend:${input.approvalId}`)) return state.stored.get(`resend:${input.approvalId}`);
      const result = input.domain === 'GOODS' ? goodsResendResult(input) : ticketResendResult(input);
      state.stored.set(`resend:${input.approvalId}`, result);
      state.effects += 1;
      await state.onResend?.(input, result);
      return result;
    },
    confirm: async (input: any) => {
      state.calls.push({ method: 'confirm', input });
      sequence.push('domain:confirm');
      if (state.handlers.confirm) return state.handlers.confirm(input);
      if (state.stored.has(`confirm:${input.approvalId}`)) return state.stored.get(`confirm:${input.approvalId}`);
      const result = domainConfirmResult(input);
      state.stored.set(`confirm:${input.approvalId}`, result);
      state.effects += 1;
      return result;
    },
  };
  return state;
}

interface Flow {
  svc: Awaited<ReturnType<typeof createService>>;
  identity: FakeIdentity;
  audit: FlakyAudit;
  store: MemoryPaymentOpsStore & any;
  reauth: TestReauth;
  payment: FakePaymentTools;
  refundOps: FakeRefundOps;
  sequence: string[];
  logs: () => string;
  headers: (role: 'viewer' | 'operator' | 'commander' | 'cs_agent' | 'cs_lead', o?: { reauth?: boolean; idempotencyKey?: string; json?: boolean }) => Record<string, string>;
  request: (tool: 'refund-resends' | 'ledger-corrections', headers: Record<string, string>, body: Record<string, unknown>) => Promise<any>;
  lookup: (role: string, query: string, token?: string) => Promise<any>;
  approve: (id: string, headers: Record<string, string>, body?: unknown) => Promise<any>;
  reject: (id: string, headers: Record<string, string>, reason: string) => Promise<any>;
  get: (id: string, headers: Record<string, string>) => Promise<any>;
  list: (headers: Record<string, string>, qs?: string) => Promise<any>;
  withdraw: (id: string, headers: Record<string, string>) => Promise<any>;
  facts: (id: string, token?: string) => Promise<any>;
  createGeneric: (headers: Record<string, string>, kind: string) => Promise<any>;
  close: () => Promise<void>;
}

let f: Flow | undefined;
beforeEach(async () => {
  f = await openFlow();
});
afterEach(async () => {
  await f?.close();
  f = undefined;
});

async function openFlow(): Promise<Flow> {
  const clock = fakeClock({ now: NOW });
  const identity = new FakeIdentity();
  const audit = new FlakyAudit();
  const store = new MemoryPaymentOpsStore(audit) as MemoryPaymentOpsStore & any;
  const reauth = new TestReauth();
  const sequence: string[] = [];
  const payment = fakePaymentTools(sequence);
  const refundOps = fakeRefundOps(sequence);
  const chunks: string[] = [];
  const destination = new Writable({
    write(chunk, _e, cb) {
      chunks.push(String(chunk));
      cb();
    },
  });
  const svc = await createService({
    name: 'ops-svc-payment-tools',
    module: AppModule.register({
      memory: true,
      auditChain: audit,
      payouts: { payments: new UnavailablePayoutPaymentClient(), settlementPayments: new UnavailablePayoutPaymentClient(), reauth },
      approvals: { reauth, paymentOpsStore: store, paymentTools: payment, refundOps } as never,
    }),
    env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: INTERNAL_TOKEN },
    clock,
    logDestination: destination,
    adminAuthz: identity,
  });
  const headers: Flow['headers'] = (role, o = {}) => {
    const h = identity.ops(role);
    if (o.reauth) reauth.accountOf.set(h['x-session-id']!, h['x-user-id']!);
    return { ...h, ...(o.json === false ? {} : { 'content-type': 'application/json' }), ...(o.reauth ? { 'x-reauth-token': 'approval-token' } : {}), ...(o.idempotencyKey ? { 'idempotency-key': o.idempotencyKey } : {}) };
  };
  const request: Flow['request'] = (tool, h, body) =>
    svc.http.inject({ method: 'POST', url: `/v1/ops/payment-tools/${tool}`, headers: h, payload: JSON.stringify(body) });
  const lookup: Flow['lookup'] = (role, query, token) =>
    svc.http.inject({ method: 'GET', url: `/v1/ops/payment-tools/pg-lookups${query}`, headers: { ...identity.ops(role as never), ...(token === undefined ? {} : { 'x-peaket-internal-token': token }) } });
  const approve: Flow['approve'] = (id, h, body) =>
    svc.http.inject({ method: 'POST', url: `/v1/ops/approval-requests/${id}/approvals`, headers: { ...h, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  const reject: Flow['reject'] = (id, h, reason) =>
    svc.http.inject({ method: 'POST', url: `/v1/ops/approval-requests/${id}/rejections`, headers: { ...h, 'content-type': 'application/json' }, payload: JSON.stringify({ reason }) });
  const get: Flow['get'] = (id, h) => svc.http.inject({ method: 'GET', url: `/v1/ops/approval-requests/${id}`, headers: h });
  const list: Flow['list'] = (h, qs = '') => svc.http.inject({ method: 'GET', url: `/v1/ops/approval-requests${qs}`, headers: h });
  const withdraw: Flow['withdraw'] = (id, h) =>
    svc.http.inject({ method: 'POST', url: `/v1/ops/approval-requests/${id}/withdrawals`, headers: { ...h, 'content-type': 'application/json' }, payload: JSON.stringify({ reason: '철회' }) });
  const facts: Flow['facts'] = (id, token = INTERNAL_TOKEN) =>
    svc.http.inject({ method: 'GET', url: `/internal/v1/payment-ops-actions/${id}`, headers: token === '' ? {} : { 'x-peaket-internal-token': token } });
  const createGeneric: Flow['createGeneric'] = (h, kind) =>
    svc.http.inject({ method: 'POST', url: '/v1/ops/approval-requests', headers: { ...h, 'idempotency-key': randomUUID() }, payload: JSON.stringify({ kind, targetRef: CANCELLATION, amount: 8_000, reasonCode: 'REFUND_RESEND', reasonText: '일반 승인 경로 시도' }) });
  return { svc, identity, audit, store, reauth, payment, refundOps, sequence, logs: () => chunks.join(''), headers, request, lookup, approve, reject, get, list, withdraw, facts, createGeneric, close: () => svc.close() };
}

const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, any>;
const resendBody = (over: Record<string, unknown> = {}) => ({ domain: 'TICKET', targetId: CANCELLATION, orderId: ORDER_ID, cancellationId: CANCELLATION, attempt: 1, amount: 8_000, reason: REASON, ...over });
const correctionBody = (over: Record<string, unknown> = {}) => ({ domain: 'TICKET', targetId: CANCELLATION, orderId: ORDER_ID, cancellationId: CANCELLATION, attempt: 1, amount: 8_000, reason: REASON, ...over });

async function createToolRequest(flow: Flow, tool: 'refund-resends' | 'ledger-corrections', role: 'operator' | 'commander' = 'operator', key = KEY_A, over: Record<string, unknown> = {}) {
  const h = flow.headers(role, { idempotencyKey: key });
  const res = await flow.request(tool, h, tool === 'refund-resends' ? resendBody(over) : correctionBody(over));
  expect(res.statusCode, res.payload).toBe(202);
  return { res, body: json(res), headers: h, approvalId: json(res).approvalId as string, accountId: h['x-user-id']! };
}

describe('P-T80 ③ 운영 콘솔 원문 조회는 역할 제한·감사·닫힘을 지킨다', () => {
  test('P-T80 ③ operator·commander는 200 조회와 no-store를 받고 감사 PAYMENT_TOOL_LOOKUP_VIEWED에 안전한 칸만 남는다', async () => {
    const raw = { orderId: ORDER_ID, status: 'PARTIAL_CANCELED', card: { number: PII.card }, phone: PII.phone, email: PII.email, accountNumber: PII.accountNumber, secret: PII.secret };
    f!.payment.lookupResult = defaultLookup(raw);
    for (const role of ['operator', 'commander'] as const) {
      const h = f!.headers(role, { json: false });
      // 요청과 감사 단언이 같은 계정을 쓰도록 그 머리로 직접 조회한다
      const res = await f!.svc.http.inject({ method: 'GET', url: `/v1/ops/payment-tools/pg-lookups?orderId=${ORDER_ID}`, headers: h });
      expect(res.statusCode, res.payload).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const body = json(res);
      expect(body).toMatchObject({
        payment: { paymentId: PAYMENT_ID, orderId: ORDER_ID, pg: 'TOSS', amount: 50_000, cancelledAmount: 10_000 },
        cancellations: [expect.objectContaining({ idemKey: `cancel-${CANCELLATION}-a1`, attempt: 1, amount: 8_000, status: 'REQUESTED', expectedBalance: 40_000 })],
        lookup: { outcome: 'FOUND', statusNormalized: 'PARTIAL_CANCELED', totalAmount: 50_000, balanceAmount: 40_000, rawTruncated: false, cancelSummary: { known: true, successfulAmounts: [10_000], pending: false } },
      });
      expect(body.lookup.raw).toEqual(raw);
      const last = f!.audit.entries.at(-1)!;
      expect(last.recordType).toBe('PAYMENT_TOOL_LOOKUP_VIEWED');
      expect(last.recordId === PAYMENT_ID || last.recordId === ORDER_ID).toBe(true);
      expect(Object.keys(last.payload ?? {}).sort()).toEqual(['actorId', 'actorRole', 'orderId', 'outcome', 'paymentId', 'rawPresent', 'rawTruncated'].sort());
      expect(last.payload).toMatchObject({ actorId: h['x-user-id'], actorRole: role, paymentId: PAYMENT_ID, orderId: ORDER_ID, outcome: 'FOUND', rawPresent: true, rawTruncated: false });
      const auditText = JSON.stringify(f!.audit.entries);
      for (const value of [PII.card, PII.phone, PII.email, PII.accountNumber, PII.secret]) expect(auditText).not.toContain(value);
      expect(auditText).not.toContain('"raw"');
    }
    // paymentId 조회도 그대로 넘긴다
    await f!.lookup('operator', `?paymentId=${PAYMENT_ID}`);
    expect(f!.payment.calls.at(-1)).toEqual({ method: 'lookup', input: { paymentId: PAYMENT_ID } });
  });

  test('P-T80 ③ cs_agent·cs_lead·viewer는 403이고 payment 호출이 0이며, 쿼리 두 개·없음·UUID 아님은 400 invalid-query다', async () => {
    for (const role of ['cs_agent', 'cs_lead', 'viewer'] as const) {
      const res = await f!.lookup(role, `?orderId=${ORDER_ID}`);
      expect({ role, status: res.statusCode }).toEqual({ role, status: 403 });
    }
    expect(f!.payment.calls.filter((c) => c.method === 'lookup')).toHaveLength(0);
    for (const q of [`?orderId=${ORDER_ID}&paymentId=${PAYMENT_ID}`, '', '?orderId=not-a-uuid', '?paymentId=123']) {
      const res = await f!.lookup('operator', q);
      expect({ q, status: res.statusCode }).toEqual({ q, status: 400 });
      expect(json(res).type).toContain('invalid-query');
    }
    expect(f!.payment.calls.filter((c) => c.method === 'lookup')).toHaveLength(0);
  });

  test('P-T80 ③ payment가 CIRCUIT_OPEN·UNAVAILABLE·NOT_FOUND를 주면 outcome을 그대로 싣고, 감사 append가 던지면 503 dependency-unavailable로 닫힌다', async () => {
    for (const outcome of ['CIRCUIT_OPEN', 'UNAVAILABLE', 'NOT_FOUND'] as const) {
      f!.payment.lookupResult = {
        payment: defaultLookup().payment,
        cancellations: [],
        lookup: { outcome, cancelSummary: { known: false, successfulAmounts: [], pending: true }, rawTruncated: false },
      };
      const res = await f!.lookup('operator', `?orderId=${ORDER_ID}`);
      expect(res.statusCode, res.payload).toBe(200);
      expect(json(res).lookup.outcome).toBe(outcome);
      expect(json(res).lookup).not.toHaveProperty('raw');
      expect(f!.audit.entries.at(-1)).toMatchObject({ recordType: 'PAYMENT_TOOL_LOOKUP_VIEWED', payload: { outcome, rawPresent: false } });
    }

    f!.payment.lookupResult = defaultLookup({ orderId: ORDER_ID, card: PII.card });
    f!.audit.failNext = true;
    const closed = await f!.lookup('operator', `?orderId=${ORDER_ID}`);
    expect(closed.statusCode, closed.payload).toBe(503);
    expect(json(closed).type).toContain('dependency-unavailable');
    const text = closed.payload;
    for (const value of [PII.card, PII.phone, PII.email, PII.accountNumber]) expect(text).not.toContain(value);
    expect(json(closed)).not.toHaveProperty('payment');
    expect(json(closed)).not.toHaveProperty('lookup');
    expect(json(closed)).not.toHaveProperty('cancellations');
  });
});

describe('P-T80 ④ 도구 요청은 멱등 키·열린 요청 중복·사전 확인·역할 규칙으로 승인 업무를 만든다', () => {
  test('P-T80 ④ operator·commander의 refund-resends·ledger-corrections 요청은 결정적 UUIDv8 승인 ID와 202 보기·precheck를 만들고 같은 키 재요청은 같은 승인 업무다', async () => {
    let rowsSoFar = 0;
    for (const c of [
      {
        role: 'operator' as const,
        tool: 'refund-resends' as const,
        expectedPrefix: 'payment-refund-resend:',
        kind: 'PAYMENT_REFUND_RESEND',
        action: 'REFUND_RESEND',
        reasonCode: 'REFUND_RESEND',
        over: {},
        expected: { domain: 'TICKET', targetId: CANCELLATION, cancellationId: CANCELLATION },
      },
      {
        role: 'commander' as const,
        tool: 'ledger-corrections' as const,
        expectedPrefix: 'payment-ledger-correction:',
        kind: 'PAYMENT_LEDGER_CORRECTION',
        action: 'RECORD_PG_REFUND',
        reasonCode: 'RECORD_PG_REFUND',
        over: { domain: 'GOODS', targetId: GOODS_REFUND, cancellationId: FIRST_REFUND },
        expected: { domain: 'GOODS', targetId: GOODS_REFUND, cancellationId: FIRST_REFUND },
      },
    ]) {
      const h = f!.headers(c.role, { idempotencyKey: KEY_A });
      const accountId = h['x-user-id']!;
      const expectedId = uuidV8(`${c.expectedPrefix}${accountId}:${KEY_A}`);
      const bodyIn = c.tool === 'refund-resends' ? resendBody(c.over) : correctionBody(c.over);
      const res = await f!.request(c.tool, h, bodyIn);
      expect(res.statusCode, res.payload).toBe(202);
      expect(res.headers['cache-control']).toBe('no-store');
      const body = json(res);
      expect(body).toMatchObject({
        approvalId: expectedId,
        kind: c.kind,
        targetRef: c.expected.targetId,
        amount: 8_000,
        reasonCode: c.reasonCode,
        reasonText: REASON,
        requiredApprovals: 2,
        approvals: [],
        status: 'PENDING_APPROVAL',
        dueAt: null,
        requestedBy: { adminAccountId: accountId, role: c.role },
        paymentOps: {
          action: c.action,
          domain: c.expected.domain,
          targetId: c.expected.targetId,
          orderId: ORDER_ID,
          cancellationId: c.expected.cancellationId,
          attempt: 1,
          amount: 8_000,
          pg: 'TOSS',
          precheck: { payment: expect.objectContaining({ eligible: true }), domain: expect.objectContaining({ eligible: true }) },
          result: null,
          resultCode: null,
          executedAt: null,
        },
      });
      expect(f!.store.rows.get(expectedId)).toMatchObject({ approvalId: expectedId, kind: c.kind, status: 'PENDING_APPROVAL', amount: 8_000, requestedBy: accountId, reasonText: REASON });
      expect(f!.store.actions.get(expectedId)).toMatchObject({ approvalId: expectedId, action: c.action, domain: c.expected.domain, targetId: c.expected.targetId, orderId: ORDER_ID, cancellationId: c.expected.cancellationId, attempt: 1, amount: 8_000, status: 'PENDING_APPROVAL' });
      // 요청 사유 글은 감사 payload에 없고 길이만 있다
      const last = f!.audit.entries.at(-1)!;
      expect(last.recordType).toBe('PAYMENT_OPS_REQUESTED');
      expect(JSON.stringify(last.payload)).not.toContain(REASON);
      expect(last.payload).toMatchObject({ approvalId: expectedId, action: c.action, domain: c.expected.domain, targetId: c.expected.targetId, amount: 8_000, status: 'PENDING_APPROVAL' });
      // 같은 키·같은 본문 재요청은 같은 승인 업무, 사전 확인 재호출 없음
      rowsSoFar += 1;
      const callsBefore = f!.payment.calls.filter((x) => x.method !== 'lookup').length + f!.refundOps.calls.length;
      const again = await f!.request(c.tool, h, bodyIn);
      expect(again.statusCode).toBe(202);
      expect(json(again).approvalId).toBe(expectedId);
      expect(f!.payment.calls.filter((x) => x.method !== 'lookup').length + f!.refundOps.calls.length).toBe(callsBefore);
      expect(f!.store.rows.size).toBe(rowsSoFar);
      expect(f!.store.actions.size).toBe(rowsSoFar);
    }
  });

  test('P-T80 ④ 같은 키로 사유·금액·대상 하나라도 바꾸면 422 idempotency-key-reused, 키 없음·빈 키·모양 틀림은 400 idempotency-key-invalid다', async () => {
    const created = await createToolRequest(f!, 'refund-resends');
    for (const over of [{ reason: '다른 사유' }, { amount: 8_001 }, { targetId: GOODS_REFUND, cancellationId: GOODS_REFUND }]) {
      const res = await f!.request('refund-resends', created.headers, resendBody(over));
      expect({ over, status: res.statusCode }).toEqual({ over, status: 422 });
      expect(json(res).type).toContain('idempotency-key-reused');
    }
    for (const badKey of [undefined, '', 'not-a-uuid', '11111111-1111-1111-1111-111111111111']) {
      const h = f!.headers('operator', { json: true });
      if (badKey !== undefined) h['idempotency-key'] = badKey;
      const res = await f!.request('refund-resends', h, resendBody());
      expect({ badKey, status: res.statusCode }).toEqual({ badKey, status: 400 });
      expect(json(res).type).toContain('idempotency-key-invalid');
    }
    // 모르는 칸·빈 사유·시도 밖·금액 0·UUID 아님은 400
    for (const body of [resendBody({ extra: 1 }), resendBody({ reason: '   ' }), resendBody({ attempt: 4 }), resendBody({ amount: 0 }), resendBody({ targetId: 'NOT-A-UUID' })]) {
      const res = await f!.request('refund-resends', f!.headers('operator', { idempotencyKey: randomUUID() }), body);
      expect({ body, status: res.statusCode }).toEqual({ body, status: 400 });
    }
    expect(f!.store.rows.size).toBe(1);
    expect(f!.store.actions.size).toBe(1);
  });

  test('P-T80 ④ 다른 키로 같은 취소 행에 두 번째 요청하면 409 payment-ops-request-open이고 행은 하나다', async () => {
    const first = await createToolRequest(f!, 'refund-resends', 'operator', KEY_A);
    const res = await f!.request('refund-resends', f!.headers('operator', { idempotencyKey: KEY_B }), resendBody());
    expect(res.statusCode, res.payload).toBe(409);
    expect(json(res).type).toContain('payment-ops-request-open');
    expect(f!.store.rows.size).toBe(1);
    expect(f!.store.actions.size).toBe(1);
    expect(f!.store.rows.has(first.approvalId)).toBe(true);
    // 반려·완료처럼 닫힌 뒤에는 새 요청을 만들 수 있다
    const c = f!.headers('commander');
    expect((await f!.reject(first.approvalId, c, '사유 부족')).statusCode).toBe(200);
    const reopened = await f!.request('refund-resends', f!.headers('operator', { idempotencyKey: KEY_B }), resendBody());
    expect(reopened.statusCode, reopened.payload).toBe(202);
    expect(f!.store.rows.size).toBe(2);
  });

  test('P-T80 ④ payment 또는 도메인 eligible:false면 422 payment-ops-precheck-failed이고 승인 업무·action 행이 없으며, 사전 확인 장애는 503이다', async () => {
    const before = { rows: f!.store.rows.size, actions: f!.store.actions.size };
    f!.payment.handlers.refundResendCheck = () => ({ eligible: false, code: 'CANCEL_TOO_RECENT' });
    const paymentRefused = await f!.request('refund-resends', f!.headers('operator', { idempotencyKey: KEY_A }), resendBody());
    expect(paymentRefused.statusCode, paymentRefused.payload).toBe(422);
    expect(json(paymentRefused).type).toContain('payment-ops-precheck-failed');
    expect(f!.refundOps.calls).toHaveLength(0);
    expect({ rows: f!.store.rows.size, actions: f!.store.actions.size }).toEqual(before);

    f!.payment.handlers.refundResendCheck = undefined;
    f!.refundOps.handlers.check = () => ({ eligible: false, code: 'REFUND_STATE' });
    const domainRefused = await f!.request('refund-resends', f!.headers('operator', { idempotencyKey: KEY_A }), resendBody());
    expect(domainRefused.statusCode, domainRefused.payload).toBe(422);
    expect(json(domainRefused).type).toContain('payment-ops-precheck-failed');
    expect({ rows: f!.store.rows.size, actions: f!.store.actions.size }).toEqual(before);

    f!.refundOps.handlers.check = () => { throw new ProblemError({ type: 'dependency-unavailable', status: 503, title: '도메인 서비스에 연결하지 못했습니다' }); };
    const unavailable = await f!.request('refund-resends', f!.headers('operator', { idempotencyKey: KEY_A }), resendBody());
    expect(unavailable.statusCode, unavailable.payload).toBe(503);
    expect(json(unavailable).type).toContain('dependency-unavailable');
    expect({ rows: f!.store.rows.size, actions: f!.store.actions.size }).toEqual(before);
  });

  test('P-T80 ④ cs_*·viewer 요청은 403이고, 일반 POST /v1/ops/approval-requests에 새 종류를 보내면 422 approval-kind-not-allowed다', async () => {
    for (const role of ['cs_agent', 'cs_lead', 'viewer'] as const) {
      const res = await f!.request('refund-resends', f!.headers(role, { idempotencyKey: randomUUID() }), resendBody());
      expect({ role, status: res.statusCode }).toEqual({ role, status: 403 });
    }
    expect(f!.store.rows.size).toBe(0);
    expect(f!.payment.calls.filter((c) => c.method !== 'lookup')).toHaveLength(0);
    for (const kind of ['PAYMENT_REFUND_RESEND', 'PAYMENT_LEDGER_CORRECTION']) {
      const res = await f!.createGeneric(f!.headers('operator'), kind);
      expect({ kind, status: res.statusCode }).toEqual({ kind, status: 422 });
      expect(json(res).type).toContain('approval-kind-not-allowed');
    }
    expect(f!.store.rows.size).toBe(0);
  });
});

describe('P-T80 ⑤ 승인은 요청자 아닌 commander가 패스키 재인증으로만 하고 반려·철회·가시성은 제한된다', () => {
  test('P-T80 ⑤ 요청자·다른 operator·cs_lead는 403이고 commander라도 재인증 없음·틀림·세션 불일치·확인기 장애는 403/503이며 투표·실행이 없다', async () => {
    // 요청자를 commander로 만든 경우 자기 승인
    const selfReq = await createToolRequest(f!, 'refund-resends', 'commander', KEY_A, { cancellationId: CANCELLATION });
    // 같은 commander 계정의 두 번째 세션을 만들어 요청자 본인이 승인한다
    const selfAccount = selfReq.accountId;
    const selfSession = randomUUID();
    f!.identity.answers.set(`${selfAccount}/${selfSession}`, { valid: true, role: 'commander' });
    f!.reauth.accountOf.set(selfSession, selfAccount);
    const selfHeaders = { 'x-user-id': selfAccount, 'x-session-id': selfSession, 'x-user-aud': 'ops', 'x-user-scope': '', 'x-reauth-token': 'approval-token' };
    const selfRes = await f!.approve(selfReq.approvalId, selfHeaders);
    expect(selfRes.statusCode).toBe(403);
    expect(json(selfRes).type).toContain('approval-self-not-allowed');

    const { approvalId } = await createToolRequest(f!, 'refund-resends', 'operator', KEY_B, { cancellationId: GOODS_REFUND, targetId: GOODS_REFUND });
    const before = JSON.stringify({ row: f!.store.rows.get(approvalId), action: f!.store.actions.get(approvalId), votes: f!.store.votes.length });
    const execBefore = f!.payment.calls.length + f!.refundOps.calls.length;

    // 다른 operator는 경로 역할 가드 403
    const operatorApprover = await f!.approve(approvalId, f!.headers('operator', { reauth: true }));
    expect(operatorApprover.statusCode).toBe(403);
    // cs_lead는 도메인 역할 거절 403 approval-role-required
    const leadApprover = await f!.approve(approvalId, f!.headers('cs_lead', { reauth: true }));
    expect(leadApprover.statusCode).toBe(403);
    expect(json(leadApprover).type).toContain('approval-role-required');
    // commander 재인증 토큰 없음·틀림
    for (const h of [f!.headers('commander', { json: false }), { ...f!.headers('commander', { json: false }), 'x-reauth-token': 'wrong-token' }]) {
      const res = await f!.approve(approvalId, h);
      expect(res.statusCode).toBe(403);
      expect(res.payload).toContain('reauth-required');
    }
    // 세션·계정 불일치
    const mismatch = f!.headers('commander', { reauth: true });
    f!.reauth.accountOf.set(mismatch['x-session-id']!, randomUUID());
    const mismatchRes = await f!.approve(approvalId, mismatch);
    expect(mismatchRes.statusCode).toBe(403);
    expect(mismatchRes.payload).toContain('reauth-required');
    // 확인기 장애
    const unavailable = f!.headers('commander', { reauth: true });
    f!.reauth.unavailable = true;
    const unavailRes = await f!.approve(approvalId, unavailable);
    expect(unavailRes.statusCode, unavailRes.payload).toBe(503);
    expect(unavailRes.payload).toContain('reauth-unavailable');
    f!.reauth.unavailable = false;

    expect(JSON.stringify({ row: f!.store.rows.get(approvalId), action: f!.store.actions.get(approvalId), votes: f!.store.votes.length })).toBe(before);
    expect(f!.payment.calls.length + f!.refundOps.calls.length).toBe(execBefore);
    expect(f!.store.rows.get(approvalId)).toMatchObject({ status: 'PENDING_APPROVAL' });
    expect(f!.store.votes).toHaveLength(0);
  });

  test('P-T80 ⑤ 패스키 포함 유효 재인증이면 vote 1·approval EXECUTING·action EXECUTING·감사 PAYMENT_OPS_EXECUTING이 저장되고 실행기가 불린다', async () => {
    const { approvalId, accountId } = await createToolRequest(f!, 'refund-resends', 'operator', KEY_A);
    const commander = f!.headers('commander', { reauth: true });
    // 실행 중에 payment 보정 호출로 사실을 본다(내부 GET /internal/v1/payment-ops-actions/{id})
    let seenDuringExec: any;
    f!.refundOps.onResend = async () => {
      seenDuringExec = await f!.facts(approvalId);
    };
    const callsBefore = f!.payment.calls.length + f!.refundOps.calls.length;
    const res = await f!.approve(approvalId, commander);
    expect(res.statusCode, res.payload).toBe(200);
    expect(json(res)).toMatchObject({ approvalId, status: 'DONE' });
    const votes = f!.store.votes.filter((v: any) => v.approvalId === approvalId);
    expect(votes).toHaveLength(1);
    expect(votes[0]).toMatchObject({ approvalId, approverId: commander['x-user-id'], requesterId: accountId });
    expect(f!.store.rows.get(approvalId)).toMatchObject({ status: 'DONE' });
    expect(f!.store.actions.get(approvalId)).toMatchObject({ approvalId, status: 'DONE' });
    const types = f!.audit.entries.map((e) => e.recordType);
    expect(types).toContain('PAYMENT_OPS_EXECUTING');
    expect(types).toContain('PAYMENT_OPS_APPROVED');
    expect(f!.payment.calls.length + f!.refundOps.calls.length).toBeGreaterThan(callsBefore);
    expect(seenDuringExec?.headers?.['cache-control']).toBe('no-store');
  });

  test('P-T80 ⑤ 내부 승인 사실 경로는 EXECUTING·2인·요청자≠승인자·대상·금액·시도만 싣고 없거나 다른 종류면 404·내부 토큰이 틀리면 403이다', async () => {
    const { approvalId, headers } = await createToolRequest(f!, 'ledger-corrections', 'operator', KEY_A);
    const commander = f!.headers('commander', { reauth: true });
    const factsDuring: any[] = [];
    f!.payment.onLedgerCorrection = async () => {
      const r = await f!.facts(approvalId);
      factsDuring.push({ status: r.statusCode, cc: r.headers['cache-control'], body: json(r) });
    };
    // 도메인 확인이 payment 보정을 부르기 전에 사실이 EXECUTING이어야 한다
    const res = await f!.approve(approvalId, commander);
    expect(res.statusCode, res.payload).toBe(200);
    expect(factsDuring).toHaveLength(1);
    expect(factsDuring[0]).toMatchObject({ status: 200, cc: 'no-store' });
    expect(factsDuring[0].body).toMatchObject({
      approvalId,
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
      requestedBy: headers['x-user-id'],
      approvals: [commander['x-user-id']],
      approvedBy: commander['x-user-id'],
      approvedAt: new Date(NOW).toISOString(),
    });
    expect(factsDuring[0].body.resultCode ?? null).toBeNull();
    expect(JSON.stringify(factsDuring[0].body)).not.toContain(REASON);
    expect(json(await f!.facts(approvalId))).toMatchObject({ status: 'DONE' });
    // 없음 404, 내부 토큰 없음·틀림 403
    expect((await f!.facts(randomUUID())).statusCode).toBe(404);
    expect((await f!.facts(approvalId, 'wrong-token')).statusCode).toBe(403);
    expect((await f!.facts(approvalId, '')).statusCode).toBe(403);
  });

  test('P-T80 ⑤ 반려는 다른 commander가 PENDING_APPROVAL에서만 사유 필수로 하고 EXECUTING·FAILED·DONE 반려는 409이며 철회는 404다', async () => {
    const first = await createToolRequest(f!, 'refund-resends', 'operator', KEY_A);
    const beforeVotes = f!.store.votes.length;
    const empty = await f!.reject(first.approvalId, f!.headers('commander'), '');
    expect(empty.statusCode).toBeGreaterThanOrEqual(400);
    expect(empty.statusCode).toBeLessThan(500);
    const blank = await f!.reject(first.approvalId, f!.headers('commander'), '   ');
    expect([400, 422]).toContain(blank.statusCode);
    expect(f!.store.rows.get(first.approvalId)).toMatchObject({ status: 'PENDING_APPROVAL' });
    // cs_lead는 도메인 역할 거절 403 approval-role-required
    const leadReject = await f!.reject(first.approvalId, f!.headers('cs_lead', { json: false }), 'cs_lead 반려');
    expect(leadReject.statusCode).toBe(403);
    expect(json(leadReject).type).toContain('approval-role-required');
    // 요청자 본인이 commander면 반려도 403 approval-self-not-allowed
    const commanderRequester = await createToolRequest(f!, 'refund-resends', 'commander', randomUUID(), { cancellationId: '0195f3a0-0000-7000-8000-00000000c497', targetId: '0195f3a0-0000-7000-8000-00000000c497' });
    // 요청 생성이 이미 부른 사전 확인 호출 수를 반려 전에 기억한다. 반려는 사전 확인·실행을 새로 부르지 않는다
    const precheckCallsOf = () => ({ payment: f!.payment.calls.filter((c) => c.method !== 'lookup').length, domain: f!.refundOps.calls.length });
    const callsBeforeReject = precheckCallsOf();
    const selfReject = await f!.reject(commanderRequester.approvalId, commanderRequester.headers, '요청자 반려');
    expect(selfReject.statusCode).toBe(403);
    expect(json(selfReject).type).toContain('approval-self-not-allowed');
    // commander 정상 반려
    const rejectRes = await f!.reject(first.approvalId, f!.headers('commander'), '근거가 부족하다');
    expect(rejectRes.statusCode, rejectRes.payload).toBe(200);
    expect(json(rejectRes)).toMatchObject({ status: 'REJECTED', closeReason: '근거가 부족하다' });
    expect(f!.store.rows.get(first.approvalId)).toMatchObject({ status: 'REJECTED', closeReason: '근거가 부족하다' });
    expect(f!.store.actions.get(first.approvalId)).toMatchObject({ status: 'REJECTED' });
    expect(f!.store.votes.length).toBe(beforeVotes);
    expect(f!.audit.entries.at(-1)).toMatchObject({ recordType: 'PAYMENT_OPS_REJECTED' });
    expect(JSON.stringify(f!.audit.entries.at(-1)?.payload)).not.toContain('근거가 부족하다');
    expect(precheckCallsOf()).toEqual(callsBeforeReject);
    // REJECTED 다시 반려 409·철회 404도 사전 확인 호출을 늘리지 않는다
    expect((await f!.reject(first.approvalId, f!.headers('commander'), '또 반려')).statusCode).toBe(409);
    const withdrawRes = await f!.withdraw(first.approvalId, f!.headers('commander'));
    expect(withdrawRes.statusCode).toBe(404);
    expect(precheckCallsOf()).toEqual(callsBeforeReject);

    // FAILED 반려 409
    const failing = await createToolRequest(f!, 'refund-resends', 'operator', KEY_B, { cancellationId: GOODS_REFUND, targetId: GOODS_REFUND });
    f!.refundOps.handlers.resend = () => { throw new ProblemError({ type: 'refund-ops-conflict', status: 409, title: '충돌' }); };
    expect((await f!.approve(failing.approvalId, f!.headers('commander', { reauth: true }))).statusCode).toBe(200);
    expect(f!.store.rows.get(failing.approvalId)).toMatchObject({ status: 'FAILED' });
    const beforeFailedReject = precheckCallsOf();
    const failedReject = await f!.reject(failing.approvalId, f!.headers('commander'), '실패 반려');
    expect(failedReject.statusCode).toBe(409);
    expect(precheckCallsOf()).toEqual(beforeFailedReject);

    // EXECUTING 반려 409
    const executing = await createToolRequest(f!, 'refund-resends', 'operator', randomUUID(), { cancellationId: '0195f3a0-0000-7000-8000-00000000c496', targetId: '0195f3a0-0000-7000-8000-00000000c496' });
    f!.store.rows.set(executing.approvalId, { ...f!.store.rows.get(executing.approvalId), status: 'EXECUTING' });
    f!.store.actions.set(executing.approvalId, { ...f!.store.actions.get(executing.approvalId), status: 'EXECUTING' });
    const beforeExecutingReject = precheckCallsOf();
    expect((await f!.reject(executing.approvalId, f!.headers('commander'), '실행 중 반려')).statusCode).toBe(409);
    expect(precheckCallsOf()).toEqual(beforeExecutingReject);

    // DONE 반려 409
    const done = await createToolRequest(f!, 'refund-resends', 'operator', randomUUID(), { cancellationId: '0195f3a0-0000-7000-8000-00000000c499', targetId: '0195f3a0-0000-7000-8000-00000000c499' });
    f!.refundOps.handlers.resend = undefined;
    expect((await f!.approve(done.approvalId, f!.headers('commander', { reauth: true }))).statusCode).toBe(200);
    expect(f!.store.rows.get(done.approvalId)).toMatchObject({ status: 'DONE' });
    const beforeDoneReject = precheckCallsOf();
    expect((await f!.reject(done.approvalId, f!.headers('commander'), '완료 반려')).statusCode).toBe(409);
    expect(precheckCallsOf()).toEqual(beforeDoneReject);
  });

  test('P-T80 ⑤ 결제 도구 승인은 요청자와 commander에게만 목록·상세에 보이고 다른 operator·cs_*는 404·목록 제외, viewer는 403이다', async () => {
    const { approvalId, headers: requesterHeaders } = await createToolRequest(f!, 'refund-resends', 'operator', KEY_A);
    expect((await f!.get(approvalId, requesterHeaders)).statusCode).toBe(200);
    const commander = f!.headers('commander', { json: false });
    expect((await f!.get(approvalId, commander)).statusCode).toBe(200);
    for (const role of ['operator', 'cs_lead', 'cs_agent'] as const) {
      const h = f!.headers(role, { json: false });
      expect({ role, status: (await f!.get(approvalId, h)).statusCode }).toEqual({ role, status: 404 });
      const page = await f!.list(h);
      expect(page.statusCode).toBe(200);
      expect(json(page).items.map((i: any) => i.approvalId), role).not.toContain(approvalId);
    }
    const viewer = await f!.get(approvalId, f!.headers('viewer', { json: false }));
    expect(viewer.statusCode).toBe(403);
    expect((await f!.list(f!.headers('viewer', { json: false }))).statusCode).toBe(403);
    const commanderPage = await f!.list(commander);
    expect(json(commanderPage).items.map((i: any) => i.approvalId)).toContain(approvalId);
    const requesterPage = await f!.list(requesterHeaders);
    expect(json(requesterPage).items.map((i: any) => i.approvalId)).toContain(approvalId);
  });
});

describe('P-T80 ⑥⑭⑮ 실행 차례·결과·재승인 멱등·실패와 감사', () => {
  test('P-T80 ⑭ 도구 2 실행은 payment check 재실행→도메인 check 재실행→도메인 refund-resends 1회이며 payment 원장 정리·결제사 직접 호출이 0이고 DONE 결과에 두 서비스 결과가 실린다', async () => {
    const { approvalId } = await createToolRequest(f!, 'refund-resends', 'operator', KEY_A);
    f!.payment.calls.length = 0;
    f!.refundOps.calls.length = 0;
    f!.sequence.length = 0;
    const res = await f!.approve(approvalId, f!.headers('commander', { reauth: true }));
    expect(res.statusCode, res.payload).toBe(200);
    expect(json(res)).toMatchObject({ approvalId, status: 'DONE', paymentOps: { resultCode: null } });
    expect(json(res).paymentOps.executedAt).toBe(new Date(NOW).toISOString());
    expect(f!.sequence).toEqual(['payment:refundResendCheck', 'domain:check', 'domain:resend']);
    expect(f!.payment.calls.map((c) => c.method)).toEqual(['refundResendCheck']);
    expect(f!.refundOps.calls.map((c) => c.method)).toEqual(['check', 'resend']);
    expect(json(res).paymentOps.result).toMatchObject({
      outcome: 'DONE',
      payment: expect.objectContaining({ eligible: true }),
      domain: expect.objectContaining({ outcome: 'REARMED', kind: 'REFUND_RESEND' }),
    });
    expect(f!.refundOps.calls.find((c) => c.method === 'resend')?.input).toMatchObject({ approvalId, domain: 'TICKET', targetId: CANCELLATION, orderId: ORDER_ID, cancellationId: CANCELLATION, attempt: 1, amount: 8_000 });
    // DONE 재승인은 409
    const again = await f!.approve(approvalId, f!.headers('commander', { reauth: true }));
    expect(again.statusCode).toBe(409);
    expect(json(again).type).toContain('approval-not-pending');
  });

  test('P-T80 ⑭ 도구 3 실행은 도메인 check→payment ledger-corrections→도메인 refund-confirmations 차례이며 성공 결과 DONE·두 결과를 싣고 굿즈 요청도 같은 차례로 돈다', async () => {
    const { approvalId } = await createToolRequest(f!, 'ledger-corrections', 'operator', KEY_A);
    // 요청 때 순서: payment check → 도메인 check
    expect(f!.sequence).toEqual(['payment:ledgerCorrectionCheck', 'domain:check']);

    f!.payment.calls.length = 0;
    f!.refundOps.calls.length = 0;
    f!.sequence.length = 0;
    const res = await f!.approve(approvalId, f!.headers('commander', { reauth: true }));
    expect(res.statusCode, res.payload).toBe(200);
    expect(json(res)).toMatchObject({ approvalId, status: 'DONE' });
    expect(f!.payment.calls.map((c) => c.method)).toEqual(['ledgerCorrection']);
    expect(f!.refundOps.calls.map((c) => c.method)).toEqual(['check', 'confirm']);
    // 실제 호출 차례는 도메인 check → payment ledgerCorrection → 도메인 confirm이어야 한다
    expect(f!.sequence).toEqual(['domain:check', 'payment:ledgerCorrection', 'domain:confirm']);
    expect(json(res).paymentOps.result).toMatchObject({
      outcome: 'DONE',
      payment: expect.objectContaining({ outcome: 'RECORDED' }),
      domain: expect.objectContaining({ outcome: 'REFUNDED', kind: 'REFUND_CONFIRM' }),
    });
    expect(f!.payment.calls.find((c) => c.method === 'ledgerCorrection')?.input).toMatchObject({ approvalId, domain: 'TICKET', targetId: CANCELLATION, orderId: ORDER_ID, cancellationId: CANCELLATION, attempt: 1, amount: 8_000 });
    expect(f!.refundOps.calls.find((c) => c.method === 'confirm')?.input).toMatchObject({ approvalId, domain: 'TICKET', targetId: CANCELLATION, orderId: ORDER_ID, cancellationId: CANCELLATION, attempt: 1, amount: 8_000 });
    expect(f!.store.rows.get(approvalId)).toMatchObject({ status: 'DONE' });
    expect((await f!.approve(approvalId, f!.headers('commander', { reauth: true }))).statusCode).toBe(409);

    // 굿즈 대상 굿즈 경로 입력 확인
    const goods = await createToolRequest(f!, 'ledger-corrections', 'operator', KEY_B, { domain: 'GOODS', targetId: GOODS_REFUND, cancellationId: FIRST_REFUND });
    f!.payment.calls.length = 0;
    f!.refundOps.calls.length = 0;
    f!.sequence.length = 0;
    const goodsRes = await f!.approve(goods.approvalId, f!.headers('commander', { reauth: true }));
    expect(goodsRes.statusCode, goodsRes.payload).toBe(200);
    expect(f!.sequence).toEqual(['domain:check', 'payment:ledgerCorrection', 'domain:confirm']);
    expect(f!.refundOps.calls.find((c) => c.method === 'check')?.input).toMatchObject({ domain: 'GOODS', targetId: GOODS_REFUND, cancellationId: FIRST_REFUND });
    expect(f!.payment.calls.find((c) => c.method === 'ledgerCorrection')?.input).toMatchObject({ domain: 'GOODS', targetId: GOODS_REFUND, cancellationId: FIRST_REFUND, attempt: 1, amount: 8_000 });
    expect(f!.refundOps.calls.find((c) => c.method === 'confirm')?.input).toMatchObject({ domain: 'GOODS', targetId: GOODS_REFUND, cancellationId: FIRST_REFUND, attempt: 1, amount: 8_000 });
  });

  test('P-T80 ⑥ 도구 2 실행 실패(도메인 409)는 FAILED·closeReason=resultCode·result.outcome=FAILED·감사 PAYMENT_OPS_FAILED이고 재승인은 새 투표 없이 같은 승인 ID로 다시 실행해 DONE된다', async () => {
    const { approvalId, accountId } = await createToolRequest(f!, 'refund-resends', 'operator', KEY_A);
    f!.refundOps.handlers.resend = () => { throw new ProblemError({ type: 'refund-ops-conflict', status: 409, title: '충돌' }); };
    const first = await f!.approve(approvalId, f!.headers('commander', { reauth: true }));
    expect(first.statusCode, first.payload).toBe(200);
    expect(json(first)).toMatchObject({
      approvalId,
      status: 'FAILED',
      paymentOps: { result: { outcome: 'FAILED' }, resultCode: expect.any(String) },
    });
    const view = json(first);
    expect(view.closeReason).toBe(view.paymentOps.resultCode);
    expect(view.paymentOps.resultCode).toContain('refund-ops-conflict');
    expect(view.paymentOps.result.code).toBe(view.paymentOps.resultCode);
    expect(f!.store.rows.get(approvalId)).toMatchObject({ status: 'FAILED', closeReason: view.paymentOps.resultCode });
    expect(f!.store.actions.get(approvalId)).toMatchObject({ status: 'FAILED', resultCode: view.paymentOps.resultCode });
    expect(f!.store.votes.filter((v: any) => v.approvalId === approvalId)).toHaveLength(1);
    const failedAudit = f!.audit.entries.filter((e) => e.recordType === 'PAYMENT_OPS_FAILED');
    expect(failedAudit).toHaveLength(1);
    expect(JSON.stringify(failedAudit[0]!.payload)).not.toContain(REASON);

    // FAILED 재승인: 새 투표 없이 같은 승인 ID로 실행기 재호출, 이번엔 성공
    f!.refundOps.handlers.resend = undefined;
    const callsBefore = f!.refundOps.calls.filter((c) => c.method === 'resend').length;
    const retry = await f!.approve(approvalId, f!.headers('commander', { reauth: true }));
    expect(retry.statusCode, retry.payload).toBe(200);
    expect(json(retry)).toMatchObject({ approvalId, status: 'DONE' });
    expect(f!.store.votes.filter((v: any) => v.approvalId === approvalId)).toHaveLength(1);
    expect(f!.refundOps.calls.filter((c) => c.method === 'resend').length).toBeGreaterThan(callsBefore);
    // 재시도 감사에 retried:true가 남는다
    const retriedAudit = f!.audit.entries.filter((e) => e.recordType === 'PAYMENT_OPS_EXECUTING' && (e.payload as any)?.retried === true);
    expect(retriedAudit.length).toBeGreaterThanOrEqual(1);
    expect(f!.audit.entries.map((e) => e.recordType)).toEqual(expect.arrayContaining(['PAYMENT_OPS_EXECUTING', 'PAYMENT_OPS_FAILED', 'PAYMENT_OPS_APPROVED']));
    expect(accountId).toBeTruthy();
  });

  test('P-T80 ⑥ 연결 실패·시간 초과는 FAILED(RESULT_UNKNOWN)로 저장하고 같은 승인 재승인으로 다시 실행한다', async () => {
    const { approvalId } = await createToolRequest(f!, 'refund-resends', 'operator', KEY_A);
    f!.refundOps.handlers.resend = () => { throw new Error('socket hang up'); };
    const res = await f!.approve(approvalId, f!.headers('commander', { reauth: true }));
    expect(res.statusCode, res.payload).toBe(200);
    expect(json(res)).toMatchObject({ approvalId, status: 'FAILED', closeReason: 'RESULT_UNKNOWN', paymentOps: { resultCode: 'RESULT_UNKNOWN', result: { outcome: 'FAILED' } } });
    expect(f!.audit.entries.at(-1)).toMatchObject({ recordType: 'PAYMENT_OPS_FAILED', payload: { approvalId, resultCode: 'RESULT_UNKNOWN' } });
  });

  test('P-T80 ⑥ EXECUTING 재진입 승인은 새 투표 없이 실행만 다시 불러 결과·도메인은 한 번만 바뀐다', async () => {
    const { approvalId } = await createToolRequest(f!, 'refund-resends', 'operator', KEY_A);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let gated = false;
    f!.refundOps.onResend = async () => {
      if (gated) return;
      gated = true;
      await gate;
    };
    const first = f!.approve(approvalId, f!.headers('commander', { reauth: true }));
    for (let i = 0; i < 1_000; i += 1) {
      if (f!.store.actions.get(approvalId)?.status === 'EXECUTING' && f!.refundOps.calls.filter((c) => c.method === 'resend').length >= 1) break;
      await new Promise((r) => setImmediate(r));
    }
    expect(f!.store.rows.get(approvalId)).toMatchObject({ status: 'EXECUTING' });
    // 겹친 두 번째 승인(다른 commander 계정)도 새 투표 없이 실행만 다시 부른다
    const secondHeaders = f!.identity.ops('commander');
    f!.reauth.accountOf.set(secondHeaders['x-session-id']!, secondHeaders['x-user-id']!);
    const second = await f!.approve(approvalId, { ...secondHeaders, 'x-reauth-token': 'approval-token' });
    release();
    const firstRes = await first;
    expect(second.statusCode, second.payload).toBe(200);
    expect(firstRes.statusCode, firstRes.payload).toBe(200);
    expect(json(second)).toMatchObject({ approvalId, status: 'DONE' });
    expect(json(firstRes)).toMatchObject({ approvalId, status: 'DONE' });
    expect(f!.store.votes.filter((v: any) => v.approvalId === approvalId)).toHaveLength(1);
    expect(f!.refundOps.effects).toBe(1);
    expect(f!.refundOps.calls.filter((c) => c.method === 'resend').length).toBeGreaterThanOrEqual(2);
  });

  test('P-T80 ⑮ 도구 3 실행 실패 ⑴ 도메인 check eligible:false는 payment ledger-corrections 0회·도메인 쓰기 0·FAILED다', async () => {
    const { approvalId } = await createToolRequest(f!, 'ledger-corrections', 'operator', KEY_A);
    f!.refundOps.handlers.check = () => ({ eligible: false, code: 'REFUND_STATE' });
    f!.payment.calls.length = 0;
    f!.refundOps.calls.length = 0;
    const res = await f!.approve(approvalId, f!.headers('commander', { reauth: true }));
    expect(res.statusCode, res.payload).toBe(200);
    expect(json(res)).toMatchObject({ approvalId, status: 'FAILED', paymentOps: { resultCode: 'REFUND_STATE', result: { outcome: 'FAILED' } } });
    expect(json(res).closeReason).toBe('REFUND_STATE');
    expect(f!.payment.calls.filter((c) => c.method === 'ledgerCorrection')).toHaveLength(0);
    expect(f!.refundOps.calls.filter((c) => c.method === 'confirm')).toHaveLength(0);
    expect(f!.refundOps.effects).toBe(0);
    expect(f!.audit.entries.filter((e) => e.recordType === 'PAYMENT_OPS_FAILED')).toHaveLength(1);
  });

  test('P-T80 ⑮ 도구 3 실행 실패 ⑵ payment 보정 409는 도메인 refund-confirmations 0회·FAILED다', async () => {
    const { approvalId } = await createToolRequest(f!, 'ledger-corrections', 'operator', KEY_A);
    f!.payment.handlers.ledgerCorrection = () => { throw new ProblemError({ type: 'payment-ops-precheck-failed', status: 422, title: '사전 확인 실패' }); };
    const res = await f!.approve(approvalId, f!.headers('commander', { reauth: true }));
    expect(res.statusCode, res.payload).toBe(200);
    expect(json(res)).toMatchObject({ approvalId, status: 'FAILED' });
    expect(json(res).paymentOps.resultCode).toContain('payment-ops-precheck-failed');
    expect(json(res).closeReason).toBe(json(res).paymentOps.resultCode);
    expect(f!.refundOps.calls.filter((c) => c.method === 'confirm')).toHaveLength(0);
    expect(f!.refundOps.effects).toBe(0);
    expect(f!.audit.entries.at(-1)).toMatchObject({ recordType: 'PAYMENT_OPS_FAILED' });
  });

  test('P-T80 ⑮ payment 보정 성공 뒤 도메인 확인 실패는 FAILED·result에 RECORDED를 남기고 재승인은 저장 결과를 재사용해 원장 추가 0·도메인 한 번 반영·감사 FAILED 뒤 APPROVED다', async () => {
    const { approvalId } = await createToolRequest(f!, 'ledger-corrections', 'operator', KEY_A);
    f!.refundOps.handlers.confirm = () => { throw new ProblemError({ type: 'refund-ops-conflict', status: 409, title: '도메인 충돌' }); };
    const first = await f!.approve(approvalId, f!.headers('commander', { reauth: true }));
    expect(first.statusCode, first.payload).toBe(200);
    expect(json(first)).toMatchObject({ approvalId, status: 'FAILED' });
    expect(json(first).paymentOps.resultCode).toContain('refund-ops-conflict');
    expect(json(first).paymentOps.result).toMatchObject({ outcome: 'FAILED' });
    expect(JSON.stringify(json(first).paymentOps.result)).toContain('RECORDED');
    expect(f!.payment.ledgerEffects).toBe(1);
    expect(f!.refundOps.effects).toBe(0);
    expect(f!.store.votes.filter((v: any) => v.approvalId === approvalId)).toHaveLength(1);

    const failIndex = f!.audit.entries.findIndex((e) => e.recordType === 'PAYMENT_OPS_FAILED');
    expect(failIndex).toBeGreaterThanOrEqual(0);
    // 재승인: payment는 같은 approvalId 저장 결과를 돌려주고 도메인 확인만 다시 해 DONE
    f!.refundOps.handlers.confirm = undefined;
    const paymentCallsBefore = f!.payment.calls.filter((c) => c.method === 'ledgerCorrection').length;
    const retry = await f!.approve(approvalId, f!.headers('commander', { reauth: true }));
    expect(retry.statusCode, retry.payload).toBe(200);
    expect(json(retry)).toMatchObject({ approvalId, status: 'DONE' });
    expect(JSON.stringify(json(retry).paymentOps.result)).toContain('RECORDED');
    expect(JSON.stringify(json(retry).paymentOps.result)).toContain('REFUNDED');
    expect(f!.payment.ledgerEffects).toBe(1);
    expect(f!.refundOps.effects).toBe(1);
    expect(f!.payment.calls.filter((c) => c.method === 'ledgerCorrection').length).toBe(paymentCallsBefore + 1);
    expect(f!.store.votes.filter((v: any) => v.approvalId === approvalId)).toHaveLength(1);
    const approveIndex = f!.audit.entries.findIndex((e) => e.recordType === 'PAYMENT_OPS_APPROVED');
    expect(approveIndex).toBeGreaterThan(failIndex);
    expect(f!.store.rows.get(approvalId)).toMatchObject({ status: 'DONE' });
    expect(f!.store.actions.get(approvalId)).toMatchObject({ status: 'DONE' });
  });

  test('P-T80 ⑮ 모양이 틀린 2xx 실행 결과는 승인을 DONE으로 만들지 않고 RESULT_UNKNOWN FAILED로 닫는다', async () => {
    // ⑴ payment 원장 보정이 200 {outcome:'FAILED'}를 주면 도메인 확인을 부르지 않고 FAILED
    const badPayment = await createToolRequest(f!, 'ledger-corrections', 'operator', KEY_A);
    f!.payment.handlers.ledgerCorrection = () => ({ outcome: 'FAILED' });
    const resPayment = await f!.approve(badPayment.approvalId, f!.headers('commander', { reauth: true }));
    expect(resPayment.statusCode, resPayment.payload).toBe(200);
    expect(json(resPayment)).toMatchObject({
      approvalId: badPayment.approvalId,
      status: 'FAILED',
      closeReason: 'RESULT_UNKNOWN',
      paymentOps: { resultCode: 'RESULT_UNKNOWN', result: { outcome: 'FAILED' } },
    });
    expect(f!.refundOps.calls.filter((c) => c.method === 'confirm')).toHaveLength(0);
    expect(f!.refundOps.effects).toBe(0);
    expect(f!.store.rows.get(badPayment.approvalId)).toMatchObject({ status: 'FAILED' });
    expect(f!.audit.entries.at(-1)).toMatchObject({ recordType: 'PAYMENT_OPS_FAILED' });

    // ⑵ 도메인 확인이 200 {outcome:'REFUNDED'}처럼 kind가 빠진 결과를 주면 FAILED
    f!.payment.handlers.ledgerCorrection = undefined;
    f!.refundOps.handlers.confirm = () => ({ outcome: 'REFUNDED' });
    const badConfirm = await createToolRequest(f!, 'ledger-corrections', 'operator', KEY_B, { cancellationId: randomUUID(), targetId: randomUUID() });
    const resConfirm = await f!.approve(badConfirm.approvalId, f!.headers('commander', { reauth: true }));
    expect(resConfirm.statusCode, resConfirm.payload).toBe(200);
    expect(json(resConfirm)).toMatchObject({
      approvalId: badConfirm.approvalId,
      status: 'FAILED',
      closeReason: 'RESULT_UNKNOWN',
      paymentOps: { resultCode: 'RESULT_UNKNOWN', result: { outcome: 'FAILED' } },
    });
    expect(f!.refundOps.calls.filter((c) => c.method === 'confirm')).toHaveLength(1);
    expect(f!.store.rows.get(badConfirm.approvalId)).toMatchObject({ status: 'FAILED' });

    // ⑶ 도구 2 환불 재전송이 200 {outcome:'REFUNDED', kind:'REFUND_CONFIRM'}처럼 다른 종류 결과를 주면 DONE이 아니다
    f!.refundOps.handlers.confirm = undefined;
    f!.refundOps.handlers.resend = () => ({ outcome: 'REFUNDED', kind: 'REFUND_CONFIRM' });
    const badResend = await createToolRequest(f!, 'refund-resends', 'operator', KEY_A, { cancellationId: randomUUID(), targetId: randomUUID() });
    const resResend = await f!.approve(badResend.approvalId, f!.headers('commander', { reauth: true }));
    expect(resResend.statusCode, resResend.payload).toBe(200);
    expect(json(resResend)).toMatchObject({
      approvalId: badResend.approvalId,
      status: 'FAILED',
      closeReason: 'RESULT_UNKNOWN',
      paymentOps: { resultCode: 'RESULT_UNKNOWN', result: { outcome: 'FAILED' } },
    });
    expect(f!.store.rows.get(badResend.approvalId)).toMatchObject({ status: 'FAILED' });
  });
});

describe('P-T80 ⑯ ops 쪽 사전 확인·결과·감사·로그에 원문과 개인정보가 남지 않는다', () => {
  test('P-T80 ⑯ 조회·요청·승인 실행 실패를 PII가 섞인 원문·결과로 돌려도 precheck·result·action 행·감사·로그에 PII와 "raw"가 0건이고 사유는 상세 reasonText에만 있다', async () => {
    const reason = `사유 원문 SECRET-REASON-TEXT-1234`;
    const piiValues = [PII.card, PII.phone, PII.email, PII.accountNumber, PII.secret];
    // 도구 1: 결제사 원문(가려져야 할 PII 키 포함)을 조회해도 감사·로그에 원문/PII가 없다
    f!.payment.lookupResult = defaultLookup({ orderId: ORDER_ID, card: { number: PII.card }, phone: PII.phone, email: PII.email, accountNumber: PII.accountNumber, secret: PII.secret });
    const lookupRes = await f!.lookup('operator', `?orderId=${ORDER_ID}`);
    expect(lookupRes.statusCode).toBe(200);
    expect(lookupRes.headers['cache-control']).toBe('no-store');

    // payment/domain fake가 정규화 결과 바깥에 원문·PII 칸을 섞어 보내도 ops가 그것을 precheck·result·행에 남기지 않아야 한다
    const extra = { raw: { card: PII.card, phone: PII.phone, email: PII.email, accountNumber: PII.accountNumber, secret: PII.secret }, card: PII.card, phone: PII.phone, email: PII.email, accountNumber: PII.accountNumber, customerPhone: PII.phone };
    f!.payment.handlers.refundResendCheck = (input: any) => ({ ...paymentEligible(input), ...extra });
    f!.refundOps.handlers.check = (input: any) => ({ ...domainEligible(input), ...extra });
    f!.refundOps.handlers.resend = () => {
      throw new ProblemError({ type: 'refund-ops-conflict', status: 409, title: '도메인 충돌', detail: `서버 원문 ${PII.card} ${PII.phone} ${PII.email} ${PII.accountNumber}` });
    };
    const h = f!.headers('operator', { idempotencyKey: KEY_A });
    const created = await f!.request('refund-resends', h, resendBody({ reason }));
    expect(created.statusCode, created.payload).toBe(202);
    const approvalId = json(created).approvalId as string;
    expect(json(created).reasonText).toBe(reason);
    expect(JSON.stringify(json(created).paymentOps.precheck)).not.toContain('"raw"');
    for (const value of piiValues) expect(JSON.stringify(json(created).paymentOps.precheck)).not.toContain(value);

    // 승인 실행 실패(도메인 409 detail에 PII) → FAILED, 결과·closeReason에 PII 없음
    const failed = await f!.approve(approvalId, f!.headers('commander', { reauth: true }));
    expect(failed.statusCode, failed.payload).toBe(200);
    expect(json(failed)).toMatchObject({ approvalId, status: 'FAILED' });
    expect(json(failed).closeReason).not.toContain(PII.card);
    expect(JSON.stringify(json(failed).paymentOps.result)).not.toContain('"raw"');
    for (const value of piiValues) expect(JSON.stringify(json(failed).paymentOps.result)).not.toContain(value);
    // retry 성공도 결과에 PII/raw 없음
    f!.refundOps.handlers.resend = (input: any) => ({ ...ticketResendResult(input), ...extra });
    const done = await f!.approve(approvalId, f!.headers('commander', { reauth: true }));
    expect(done.statusCode, done.payload).toBe(200);
    expect(json(done).status).toBe('DONE');
    expect(JSON.stringify(json(done).paymentOps.result)).not.toContain('"raw"');
    for (const value of piiValues) expect(JSON.stringify(json(done).paymentOps.result)).not.toContain(value);

    const storedAction = f!.store.actions.get(approvalId);
    const storedRow = f!.store.rows.get(approvalId);
    expect(storedRow.reasonText).toBe(reason);
    const auditText = JSON.stringify(f!.audit.entries);
    const actionText = JSON.stringify({ precheck: storedAction.precheck, result: storedAction.result, resultCode: storedAction.resultCode });
    const logsText = f!.logs();
    for (const [name, text] of [
      ['audit', auditText],
      ['action', actionText],
      ['logs', logsText],
    ] as const) {
      for (const value of piiValues) expect(text, `${name}:${value}`).not.toContain(value);
      expect(text, name).not.toContain('"raw"');
      expect(text, name).not.toContain(reason);
    }
    // 감사 payload에는 reasonLength만 있다(사유 글 없음)
    const requestedAudit = f!.audit.entries.find((e) => e.recordType === 'PAYMENT_OPS_REQUESTED')!;
    expect((requestedAudit.payload as any)?.reasonLength).toBe(reason.length);
    expect(Object.keys(requestedAudit.payload ?? {})).not.toContain('reasonText');
    expect(Object.keys(requestedAudit.payload ?? {})).not.toContain('reason');

    // requestedBy·commander만 상세, 다른 operator·cs_*는 404, viewer 403
    expect((await f!.get(approvalId, h)).statusCode).toBe(200);
    expect((await f!.get(approvalId, f!.headers('commander', { json: false }))).statusCode).toBe(200);
    for (const role of ['operator', 'cs_lead', 'cs_agent'] as const) {
      expect({ role, status: (await f!.get(approvalId, f!.headers(role, { json: false }))).statusCode }).toEqual({ role, status: 404 });
    }
    expect((await f!.get(approvalId, f!.headers('viewer', { json: false }))).statusCode).toBe(403);
  });
});
