// P-T80 ① 결제사 원문 조회 어댑터 시험(FEAT-payment-ops-tools-2026-12-18, ADR-0477 결정 2, docs/features/payment.md §4.1).
// 토스 모양(시뮬레이터 포함)·포트원 어댑터가 `rawQuery`로 200 JSON 원문만 보존하고,
// 취소 요약(known·successfulAmounts·pending)·없음(정해진 코드 404만)·실패(나머지 전부 UNAVAILABLE, raw 없음)를 가르는지 본다.
// 시간 초과 한도는 AbortSignal.timeout이 받는 ms를 가로채 어댑터 한도와 요청 한도의 min인지 확인한다(실제 대기 없음).
import { afterEach, describe, expect, test, vi } from 'vitest';
import { fakeClock } from '@peaket/platform';
import { TossPaymentGateway } from '../src/modules/payment/adapters/pg/toss-gateway.js';
import { SimulatorPaymentGateway } from '../src/modules/payment/adapters/pg/simulator-gateway.js';
import { PortoneGateway } from '../src/modules/payment/adapters/pg/portone-gateway.js';
import { normalizeCancelSummary } from '../src/modules/payment/server.js';

const NOW = Date.parse('2026-12-18T01:00:00.000Z');
const CLOCK = fakeClock({ now: NOW });
const ORDER_ID = '0195f3a0-0000-7000-8000-000000000001';
const TOSS_REF = 'tpk_payment_tools_raw_0001';
const PORTONE_REF = `pay-${ORDER_ID}`;
const SECRET = 'test_sk_secret_value_for_raw_lookup';

interface Reply {
  status: number;
  body?: unknown;
  raw?: string;
  reject?: unknown;
}

function responseOf(r: Reply): Response {
  return new Response(r.raw ?? (r.body === undefined ? null : JSON.stringify(r.body)), { status: r.status });
}

function scriptedFetch(replies: Reply[]) {
  const seen: { url: string; method: string }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    seen.push({ url: String(input), method: String(init?.method ?? 'GET') });
    const next = replies.shift();
    if (!next) throw new Error('답을 더 정하지 않았다');
    if (next.reject !== undefined) throw next.reject;
    return responseOf(next);
  };
  return { seen, fetchImpl };
}

const toss = (replies: Reply[], over: { readTimeoutMs?: number } = {}) => {
  const { seen, fetchImpl } = scriptedFetch(replies);
  const gateway = new TossPaymentGateway({
    baseUrl: 'http://pg.test',
    secretKey: SECRET,
    clientKey: 'test_ck_client',
    clock: CLOCK,
    fetch: fetchImpl,
    ...(over.readTimeoutMs === undefined ? {} : { readTimeoutMs: over.readTimeoutMs }),
  });
  return { gateway, seen };
};

const simulator = (replies: Reply[]) => {
  const { seen, fetchImpl } = scriptedFetch(replies);
  const gateway = new SimulatorPaymentGateway({
    baseUrl: 'http://pg.test',
    secretKey: 'sim_sk_test_value',
    clientKey: 'sim_ck_test',
    clock: CLOCK,
    fetch: fetchImpl,
  });
  return { gateway, seen };
};

const portone = (replies: Reply[], over: { readTimeoutMs?: number } = {}) => {
  const { seen, fetchImpl } = scriptedFetch(replies);
  const gateway = new PortoneGateway({
    baseUrl: 'http://pg.test',
    secret: SECRET,
    storeId: 'store-raw',
    channelKey: 'channel-raw',
    webhookSecrets: [],
    isTest: true,
    clock: CLOCK,
    fetch: fetchImpl,
    ...(over.readTimeoutMs === undefined ? {} : { readTimeoutMs: over.readTimeoutMs }),
  });
  return { gateway, seen };
};

describe('P-T80 ① 결제사 원문 조회 어댑터', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('P-T80 ① 토스 모양과 시뮬레이터는 200 JSON 원문을 그대로 보존하고 취소 목록 DONE·비-DONE을 요약한다', async () => {
    const raw = {
      paymentKey: TOSS_REF,
      orderId: ORDER_ID,
      status: 'PARTIALLY_CANCELED',
      totalAmount: 50_000,
      balanceAmount: 20_000,
      cancels: [
        { cancelAmount: 10_000, cancelStatus: 'DONE' },
        { cancelAmount: 20_000, cancelStatus: 'DONE' },
        { cancelAmount: 5_000, cancelStatus: 'REQUESTED' },
      ],
      card: { number: '4330-1234-****-123*' },
    };
    for (const [name, gw] of [
      ['TOSS', toss([{ status: 200, body: raw }]).gateway],
      ['SIMULATOR', simulator([{ status: 200, body: raw }]).gateway],
    ] as const) {
      const out = await gw.rawQuery!(TOSS_REF);
      expect(out, name).toMatchObject({
        outcome: 'FOUND',
        statusNormalized: 'PARTIAL_CANCELED',
        totalAmount: 50_000,
        balanceAmount: 20_000,
        cancelSummary: { known: true, successfulAmounts: [10_000, 20_000], pending: true },
      });
      expect(out.raw, name).toEqual(raw);
    }
  });

  test('P-T80 ① 토스 모양은 cancels가 없고 DONE·totalAmount===balanceAmount이면 빈 성공 목록·known·pending 거짓이고, 모양이 틀리면 known 거짓·pending 참이다', async () => {
    const clean = { paymentKey: TOSS_REF, orderId: ORDER_ID, status: 'DONE', totalAmount: 30_000, balanceAmount: 30_000 };
    const ok = await toss([{ status: 200, body: clean }]).gateway.rawQuery!(TOSS_REF);
    expect(ok).toMatchObject({
      outcome: 'FOUND',
      statusNormalized: 'APPROVED',
      totalAmount: 30_000,
      balanceAmount: 30_000,
      cancelSummary: { known: true, successfulAmounts: [], pending: false },
    });
    expect(ok.raw).toEqual(clean);

    for (const [what, body] of [
      ['cancels 항목에 cancelStatus 없음', { ...clean, status: 'PARTIAL_CANCELED', cancels: [{ cancelAmount: 1_000 }] }],
      ['cancels 항목에 cancelAmount가 숫자 아님', { ...clean, status: 'PARTIAL_CANCELED', cancels: [{ cancelAmount: '1000', cancelStatus: 'DONE' }] }],
      ['cancels 없이 잔액과 금액이 다름', { ...clean, status: 'DONE', totalAmount: 30_000, balanceAmount: 29_000 }],
      ['cancels 없이 상태가 DONE이 아님', { ...clean, status: 'PARTIAL_CANCELED', totalAmount: 30_000, balanceAmount: 30_000 }],
    ] as const) {
      const out = await toss([{ status: 200, body }]).gateway.rawQuery!(TOSS_REF);
      expect(out.outcome, what).toBe('FOUND');
      expect(out.cancelSummary, what).toEqual({ known: false, successfulAmounts: [], pending: true });
      expect(out.raw, what).toEqual(body);
    }
  });

  test('BX-T16 ⑬ 취소한 적이 없는 토스 결제는 cancels를 null로 답한다. 취소가 없는 것으로 읽고, 잔액이 다르면 모른다고 한다', async () => {
    const clean = { paymentKey: TOSS_REF, orderId: ORDER_ID, status: 'DONE', totalAmount: 30_000, balanceAmount: 30_000, cancels: null };
    const summaryOf = async (body: object) => (await toss([{ status: 200, body }]).gateway.rawQuery!(TOSS_REF)).cancelSummary;
    expect(await summaryOf(clean)).toEqual({ known: true, successfulAmounts: [], pending: false });
    expect(await summaryOf({ ...clean, balanceAmount: 29_000 })).toEqual({ known: false, successfulAmounts: [], pending: true });
  });

  test('P-T80 ① 포트원은 SUCCEEDED만 성공 합으로 세고 SUCCEEDED·FAILED가 아닌 항목이 있으면 pending 참이며, 없으면 PAID·cancelled=0만 known이다', async () => {
    const paid = {
      id: PORTONE_REF,
      status: 'PAID',
      amount: { total: 50_000, paid: 50_000, cancelled: 0 },
      currency: 'KRW',
    };
    const clean = await portone([{ status: 200, body: paid }]).gateway.rawQuery!(PORTONE_REF);
    expect(clean).toMatchObject({
      outcome: 'FOUND',
      statusNormalized: 'APPROVED',
      totalAmount: 50_000,
      balanceAmount: 50_000,
      cancelSummary: { known: true, successfulAmounts: [], pending: false },
    });
    expect(clean.raw).toEqual(paid);

    const mixed = {
      id: PORTONE_REF,
      status: 'PARTIALLY_CANCELLED',
      amount: { total: 50_000, paid: 50_000, cancelled: 25_500 },
      cancellations: [
        { status: 'SUCCEEDED', totalAmount: 10_000 },
        { status: 'SUCCEEDED', totalAmount: 15_500 },
        { status: 'REQUESTED', totalAmount: 5_000 },
        { status: 'FAILED', totalAmount: 1_000 },
      ],
    };
    const out = await portone([{ status: 200, body: mixed }]).gateway.rawQuery!(PORTONE_REF);
    expect(out).toMatchObject({
      outcome: 'FOUND',
      statusNormalized: 'PARTIAL_CANCELED',
      totalAmount: 50_000,
      balanceAmount: 24_500,
      cancelSummary: { known: true, successfulAmounts: [10_000, 15_500], pending: true },
    });
    expect(out.raw).toEqual(mixed);

    const noPending = {
      ...mixed,
      cancellations: [
        { status: 'SUCCEEDED', totalAmount: 10_000 },
        { status: 'FAILED', totalAmount: 2_000 },
      ],
    };
    const settled = await portone([{ status: 200, body: noPending }]).gateway.rawQuery!(PORTONE_REF);
    expect(settled.cancelSummary).toEqual({ known: true, successfulAmounts: [10_000], pending: false });

    for (const [what, body] of [
      ['cancellations 없이 cancelled가 0이 아님', { id: PORTONE_REF, status: 'PAID', amount: { total: 50_000, paid: 50_000, cancelled: 1_000 } }],
      ['cancellations 항목에 totalAmount 없음', { id: PORTONE_REF, status: 'PARTIAL_CANCELLED', amount: { total: 50_000, paid: 50_000, cancelled: 1_000 }, cancellations: [{ status: 'SUCCEEDED' }] }],
      ['cancellations 항목에 status 없음', { id: PORTONE_REF, status: 'PARTIAL_CANCELLED', amount: { total: 50_000, paid: 50_000, cancelled: 1_000 }, cancellations: [{ totalAmount: 1_000 }] }],
    ] as const) {
      const answer = await portone([{ status: 200, body }]).gateway.rawQuery!(PORTONE_REF);
      expect(answer.outcome, what).toBe('FOUND');
      expect(answer.cancelSummary, what).toEqual({ known: false, successfulAmounts: [], pending: true });
    }
  });

  test.each([
    { name: '토스 정해진 404(NOT_FOUND_PAYMENT)', kind: 'TOSS' as const, reply: { status: 404, body: { code: 'NOT_FOUND_PAYMENT' } }, want: 'NOT_FOUND' },
    { name: '토스 다른 404', kind: 'TOSS' as const, reply: { status: 404, body: { code: 'ROUTE_NOT_FOUND' } }, want: 'UNAVAILABLE' },
    { name: '포트원 정해진 404(PAYMENT_NOT_FOUND)', kind: 'PORTONE' as const, reply: { status: 404, body: { type: 'PAYMENT_NOT_FOUND' } }, want: 'NOT_FOUND' },
    { name: '포트원 다른 404', kind: 'PORTONE' as const, reply: { status: 404, body: { type: 'ROUTE_NOT_FOUND' } }, want: 'UNAVAILABLE' },
    { name: '500', kind: 'TOSS' as const, reply: { status: 500, body: { message: 'boom' } }, want: 'UNAVAILABLE' },
    { name: '429', kind: 'TOSS' as const, reply: { status: 429, body: { code: 'TOO_MANY_REQUESTS' } }, want: 'UNAVAILABLE' },
    { name: '연결 실패', kind: 'TOSS' as const, reply: { status: 0, reject: new TypeError('fetch failed') }, want: 'UNAVAILABLE' },
    { name: '시간 초과', kind: 'PORTONE' as const, reply: { status: 0, reject: new DOMException('aborted', 'TimeoutError') }, want: 'UNAVAILABLE' },
    { name: 'JSON 아님', kind: 'TOSS' as const, reply: { status: 200, raw: '<html>ok</html>' }, want: 'UNAVAILABLE' },
    { name: '배열', kind: 'TOSS' as const, reply: { status: 200, raw: '[]' }, want: 'UNAVAILABLE' },
    { name: '스칼라', kind: 'PORTONE' as const, reply: { status: 200, raw: '1' }, want: 'UNAVAILABLE' },
    {
      name: '다른 결제 참조(토스)',
      kind: 'TOSS' as const,
      reply: { status: 200, body: { paymentKey: 'tpk_other', orderId: ORDER_ID, status: 'DONE', totalAmount: 1_000, balanceAmount: 1_000 } },
      want: 'UNAVAILABLE',
    },
    {
      name: '다른 결제 참조(포트원)',
      kind: 'PORTONE' as const,
      reply: { status: 200, body: { id: 'pay-other', status: 'PAID', amount: { total: 1_000, paid: 1_000, cancelled: 0 } } },
      want: 'UNAVAILABLE',
    },
  ])('P-T80 ① $name → $want이고 raw가 없다', async ({ kind, reply, want }) => {
    const gw = kind === 'TOSS' ? toss([reply]).gateway : portone([reply]).gateway;
    const ref = kind === 'TOSS' ? TOSS_REF : PORTONE_REF;
    const out = await gw.rawQuery!(ref);
    expect(out.outcome).toBe(want);
    expect(out).not.toHaveProperty('raw');
    expect(out.cancelSummary).toMatchObject({ known: false, successfulAmounts: [] });
  });

  test('P-T80 ① timeoutMs는 어댑터 읽기 한도 안에서 min으로 전달된다(토스·포트원)', async () => {
    const seenTimeouts: number[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
      seenTimeouts.push(ms);
      return new AbortController().signal;
    });
    const tossBody = { paymentKey: TOSS_REF, orderId: ORDER_ID, status: 'DONE', totalAmount: 1_000, balanceAmount: 1_000 };
    const portoneBody = { id: PORTONE_REF, status: 'PAID', amount: { total: 1_000, paid: 1_000, cancelled: 0 } };
    await toss([{ status: 200, body: tossBody }], { readTimeoutMs: 60_000 }).gateway.rawQuery!(TOSS_REF, { timeoutMs: 10_000 });
    await toss([{ status: 200, body: tossBody }], { readTimeoutMs: 5_000 }).gateway.rawQuery!(TOSS_REF, { timeoutMs: 10_000 });
    await portone([{ status: 200, body: portoneBody }], { readTimeoutMs: 60_000 }).gateway.rawQuery!(PORTONE_REF, { timeoutMs: 10_000 });
    await portone([{ status: 200, body: portoneBody }], { readTimeoutMs: 5_000 }).gateway.rawQuery!(PORTONE_REF, { timeoutMs: 10_000 });
    expect(seenTimeouts).toEqual([10_000, 5_000, 10_000, 5_000]);
  });

  test('P-T80 ① 취소 요약의 pending이 불리언이 아니면 known 거짓·pending 참으로 닫는다', () => {
    for (const pending of [undefined, null, 'yes', 'false', 0, 1] as const) {
      const value = pending === undefined ? { known: true, successfulAmounts: [10_000] } : { known: true, successfulAmounts: [10_000], pending };
      expect(normalizeCancelSummary(value), String(pending)).toEqual({ known: false, successfulAmounts: [], pending: true });
    }
    expect(normalizeCancelSummary({ known: true, successfulAmounts: [10_000], pending: false })).toEqual({ known: true, successfulAmounts: [10_000], pending: false });
    expect(normalizeCancelSummary({ known: true, successfulAmounts: [10_000], pending: true })).toEqual({ known: true, successfulAmounts: [10_000], pending: true });
  });

  test('P-T80 ① 기존 query의 정규화 결과는 rawQuery 추가 뒤에도 그대로다', async () => {
    const body = { paymentKey: TOSS_REF, orderId: ORDER_ID, status: 'PARTIAL_CANCELED', totalAmount: 50_000, balanceAmount: 20_000 };
    const q = await toss([{ status: 200, body }]).gateway.query(TOSS_REF);
    expect(q).toMatchObject({ kind: 'FOUND', paymentRef: TOSS_REF, orderRef: ORDER_ID, status: 'PARTIAL_CANCELED', amount: 50_000, balanceAmount: 20_000 });
    const p = await portone([{ status: 200, body: { id: PORTONE_REF, status: 'PAID', amount: { total: 50_000, paid: 50_000, cancelled: 0 } } }]).gateway.query(PORTONE_REF);
    expect(p).toMatchObject({ kind: 'FOUND', paymentRef: PORTONE_REF, orderRef: ORDER_ID, status: 'APPROVED', amount: 50_000, balanceAmount: 50_000 });
  });
});
