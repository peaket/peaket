// F-06-3 S3 GET /v1/ops/settlements/{statementId}/approval-brief(SCR-046, GAT-290,
// docs/features/settlement.md §4.3·§9, docs/review/plans/F-06-3-s3.md §3·§4.2).
// cs_lead·commander만 읽고, 역할 밖은 403이며 payment를 부르지 않는다. payment 5xx·시간 초과·모양 틀림은 503이고 0원을 만들지 않는다.
// 기준 트리에는 경로가 없어 200·403 기대가 404로 실패하고, 응용 메서드도 없다.
import { Deadline, fakeClock, ProblemError, runInRequestContext } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { HttpPayoutPaymentClient, isSettlementPaymentClient, MemoryPayoutApprovalStore, PayoutApprovals, UnavailablePayoutPaymentClient } from '../src/modules/payouts/index.js';
import { opsSettlementFlow, TestReauth, type OpsRole, type OpsSettlementFlow } from './settlement-flow-support.js';

const NOW = Date.parse('2026-11-19T06:00:00.000Z');
const STATEMENT = '0194c000-0000-7000-8000-00000000f075';
const EIGHT = ['statementId', 'status', 'grossAmount', 'refundAmount', 'commissionAmount', 'commissionVat', 'offsetAmount', 'payoutAmount'];
const SENSITIVE = ['kind', 'eventId', 'periodStart', 'periodEnd', 'pg', 'pgStore', 'payoutBankCode', 'payoutAccountLast4', 'payoutBatchId', 'excludedPayments', 'holdReason', 'revision', 'supersedesId', 'disputeDueAt', 'promoterId'];
const url = (statementId = STATEMENT) => `/v1/ops/settlements/${statementId}/approval-brief`;
/** GET에는 본문이 없으므로 f.headers가 넣은 content-type을 뺀다 */
const headersOf = (headers: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(headers).filter(([key]) => key !== 'content-type'));
const get = (f: OpsSettlementFlow, headers: Record<string, string>, statementId = STATEMENT) => f.svc.http.inject({ method: 'GET', url: url(statementId), headers: headersOf(headers) });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

/** payment가 주는 원본. 브리프가 실으면 안 되는 칸을 일부러 함께 싣는다(ops가 골라내는지 본다). */
const briefOf = (o: Record<string, unknown> = {}) => ({
  statementId: STATEMENT,
  status: 'NOTIFIED',
  grossAmount: 30_000_000,
  refundAmount: 2_000_000,
  commissionAmount: 2_800_000,
  commissionVat: 280_000,
  offsetAmount: 0,
  payoutAmount: 24_920_000,
  // 아래는 payment 원본에만 있고 ops 응답에는 없어야 한다
  pg: 'TOSS',
  pgStore: 'STANDARD',
  payoutBankCode: '004',
  payoutAccountLast4: '1234',
  payoutBatchId: 'batch-1234',
  excludedPayments: ['pay-1:RECONCILIATION_MISMATCH'],
  ...o,
});

let f: OpsSettlementFlow;
beforeEach(async () => {
  f = await opsSettlementFlow(NOW);
  f.payments.briefs.set(STATEMENT, briefOf());
});
afterEach(async () => {
  await f.close();
  vi.unstubAllGlobals();
});

describe('F-06-3 S3 ops 정산 승인 브리프 HTTP', () => {
  test('[ASVS v5.0.0-8.2.1] F-06-3 S3 ① cs_agent·viewer·operator는 403이고 payment를 부르지 않는다', async () => {
    for (const role of ['cs_agent', 'viewer', 'operator'] as const satisfies readonly OpsRole[]) {
      const res = await get(f, f.headers(role));
      expect({ role, code: res.statusCode }).toEqual({ role, code: 403 });
      // 403도 경로 가드가 처리기 전에 끝날 수 있어 헤더를 따로 확인한다(계획 §3.2)
      expect({ role, cache: res.headers['cache-control'] }).toEqual({ role, cache: 'no-store' });
      // 경로 가드(플랫폼 RolesGuard)의 거절은 문제 종류 없는 403(about:blank)이다
      expect({ role, type: json(res).type }).toEqual({ role, type: 'about:blank' });
    }
    expect(f.payments.briefCalls).toEqual([]);
  });

  test('[ASVS v5.0.0-8.2.2] F-06-3 S3 ② cs_lead는 200이고 여덟 키·no-store이며 결제사·계좌·묶음·대사 제외 결제가 없다', async () => {
    const res = await get(f, f.headers('cs_lead'));
    expect(res.statusCode, res.payload).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = json(res);
    expect(Object.keys(body).sort()).toEqual([...EIGHT].sort());
    expect(body).toStrictEqual({
      statementId: STATEMENT,
      status: 'NOTIFIED',
      grossAmount: 30_000_000,
      refundAmount: 2_000_000,
      commissionAmount: 2_800_000,
      commissionVat: 280_000,
      offsetAmount: 0,
      payoutAmount: 24_920_000,
    });
    for (const key of SENSITIVE) expect(Object.keys(body), key).not.toContain(key);
    expect(res.payload).not.toContain('1234');
    expect(res.payload).not.toContain('RECONCILIATION_MISMATCH');
    expect(f.payments.briefCalls).toEqual([STATEMENT]);
  });

  test('F-06-3 S3 ③ commander도 같은 여덟 칸을 읽는다', async () => {
    const res = await get(f, f.headers('commander'));
    expect(res.statusCode, res.payload).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(json(res)).toStrictEqual({
      statementId: STATEMENT,
      status: 'NOTIFIED',
      grossAmount: 30_000_000,
      refundAmount: 2_000_000,
      commissionAmount: 2_800_000,
      commissionVat: 280_000,
      offsetAmount: 0,
      payoutAmount: 24_920_000,
    });
  });

  test('[ASVS v5.0.0-8.2.1] F-06-3 S3 ④ 응용 가드: PayoutApprovals.statementBrief를 역할 밖 행위자로 직접 불러도 403이고 payment를 부르지 않는다', async () => {
    const approvals = f.svc.app.get(PayoutApprovals);
    for (const role of ['cs_agent', 'viewer', 'operator']) {
      await expect(approvals.statementBrief(STATEMENT, { accountId: randomUUID(), sessionId: randomUUID(), role })).rejects.toMatchObject({
        status: 403,
        type: expect.stringContaining('approval-role-required'),
      });
    }
    expect(f.payments.briefCalls).toEqual([]);
    await expect(approvals.statementBrief(STATEMENT, { accountId: randomUUID(), sessionId: randomUUID(), role: 'commander' })).resolves.toMatchObject({ statementId: STATEMENT });
    expect(f.payments.briefCalls).toEqual([STATEMENT]);
  });

  test('F-06-3 S3 ⑤ 없는 정산서는 404 not-found·no-store다', async () => {
    const missingId = randomUUID();
    const res = await get(f, f.headers('cs_lead'), missingId);
    expect(res.statusCode, res.payload).toBe(404);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(json(res).type).toContain('not-found');
  });

  test('F-06-3 S3 ⑥ payment 503은 503 settlement-dependency-unavailable·no-store이고 0원을 만들지 않는다', async () => {
    f.payments.failNext.brief = new ProblemError({ type: 'settlement-dependency-unavailable', status: 503, title: '정산 서비스에 연결하지 못했습니다' });
    const unavailable = await get(f, f.headers('cs_lead'));
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.headers['retry-after']).toBe('1');
    expect(unavailable.headers['cache-control']).toBe('no-store');
    expect(json(unavailable).type).toContain('settlement-dependency-unavailable');
    expect(unavailable.payload).not.toContain('"grossAmount":0');
  });

  test('F-06-3 S3 ⑦ 어댑터는 내부 approval-brief를 부르고 payment HTTP 500·연결 실패·시간 초과를 503 settlement-dependency-unavailable로 닫는다', async () => {
    const seen: { url: string; method: string; token: string | null }[] = [];
    let reply: (init?: RequestInit) => Response | Promise<Response> = () => new Response(JSON.stringify(briefOf()), { status: 200, headers: { 'content-type': 'application/json' } });
    vi.stubGlobal('fetch', async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const req = new Request(input, init);
      seen.push({ url: req.url, method: req.method, token: req.headers.get('x-peaket-internal-token') });
      return reply(init);
    });
    const client = new HttpPayoutPaymentClient('http://payment-svc:8080', 'internal-token');
    await expect(client.getStatementBrief(STATEMENT)).resolves.toMatchObject({ statementId: STATEMENT });
    expect(seen).toEqual([{ url: `http://payment-svc:8080/internal/v1/settlements/statements/${STATEMENT}/approval-brief`, method: 'GET', token: 'internal-token' }]);

    reply = () => new Response('{}', { status: 500 });
    await expect(new HttpPayoutPaymentClient('http://payment-svc:8080', 'internal-token').getStatementBrief(STATEMENT)).rejects.toMatchObject({
      status: 503,
      type: 'settlement-dependency-unavailable',
    });
    reply = () => Promise.reject(new TypeError('fetch failed'));
    await expect(new HttpPayoutPaymentClient('http://payment-svc:8080', 'internal-token').getStatementBrief(STATEMENT)).rejects.toMatchObject({
      status: 503,
      type: 'settlement-dependency-unavailable',
    });
    // 남은 시간 1ms를 넘기면 AbortSignal.timeout이 fetch를 끊는다. 이 경로도 같은 503 종류로 닫는다(payout-dependency-unavailable이 아니다)
    reply = (init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new DOMException('The operation was aborted', 'AbortError')), { once: true });
      });
    const clock = fakeClock({ now: NOW });
    await expect(
      runInRequestContext(
        { traceId: '0'.repeat(32), deadline: Deadline.after(1, clock), route: 'GET /internal/v1/settlements/statements/{statementId}/approval-brief', method: 'GET', log: { dependency: () => undefined } as never },
        () => new HttpPayoutPaymentClient('http://payment-svc:8080', 'internal-token').getStatementBrief(STATEMENT),
      ),
    ).rejects.toMatchObject({
      status: 503,
      type: 'settlement-dependency-unavailable',
    });
    reply = () => new Response(JSON.stringify({ type: 'https://peaket.example/problems/not-found', status: 404, title: '정산서를 찾을 수 없습니다' }), { status: 404, headers: { 'content-type': 'application/problem+json' } });
    await expect(new HttpPayoutPaymentClient('http://payment-svc:8080', 'internal-token').getStatementBrief(STATEMENT)).rejects.toMatchObject({ status: 404, type: 'not-found' });
  });

  test('[ASVS v5.0.0-8.3.1] F-06-3 S3 ⑧ payment가 칸을 빠뜨리거나 문자열·소수·안전 정수 밖 금액·모르는 상태·다른 statementId를 주면 503이고 0원을 만들지 않는다', async () => {
    const malformed: Record<string, Record<string, unknown>> = {
      missing: briefOf({ grossAmount: undefined }),
      negativeGross: briefOf({ grossAmount: -1 }),
      stringAmount: briefOf({ refundAmount: '2000000' }),
      decimalAmount: briefOf({ commissionAmount: 2.5 }),
      unsafeAmount: briefOf({ payoutAmount: Number.MAX_SAFE_INTEGER + 1 }),
      unknownStatus: briefOf({ status: 'PENDING_APPROVAL' }),
      emptyStatus: briefOf({ status: '' }),
      otherStatement: briefOf({ statementId: randomUUID() }),
      nullAmount: briefOf({ offsetAmount: null }),
    };
    for (const [name, raw] of Object.entries(malformed)) {
      f.payments.briefs.set(STATEMENT, raw);
      const res = await get(f, f.headers('cs_lead'));
      expect({ name, code: res.statusCode }).toEqual({ name, code: 503 });
      expect({ name, cache: res.headers['cache-control'] }).toEqual({ name, cache: 'no-store' });
      const body = json(res);
      expect({ name, type: body.type }).toEqual({ name, type: expect.stringContaining('settlement-dependency-unavailable') });
      expect({ name, zero: body.grossAmount ?? body.payoutAmount ?? null }).toEqual({ name, zero: null });
      expect(res.payload).not.toContain('"grossAmount":0');
    }
    expect(f.payments.briefCalls).toHaveLength(Object.keys(malformed).length);
  });

  test('F-06-3 S3 ⑨ 새 경로를 더해도 GET /v1/ops/settlements 목록은 cs_lead에게 계속 403이다', async () => {
    const res = await f.svc.http.inject({ method: 'GET', url: '/v1/ops/settlements', headers: headersOf(f.headers('cs_lead')) });
    expect(res.statusCode).toBe(403);
    expect(f.payments.briefCalls).toEqual([]);
  });

  test('F-06-3 S3 ⑩ isSettlementPaymentClient는 getStatementBrief가 없는 옛 네 메서드 client를 정산 client로 받지 않는다', () => {
    const oldFour = {
      dismissDispute: async () => undefined,
      registerAdjustment: async () => ({ adjustmentId: 'a', statementId: STATEMENT, approvalId: 'p', reasonCode: 'LEDGER_ERROR', disputeId: null, amount: -1, status: 'PENDING' }),
      applyAdjustment: async () => undefined,
      voidAdjustment: async () => undefined,
    };
    expect(isSettlementPaymentClient(oldFour)).toBe(false);
  });

  test('F-06-3 S3 ⑪ UnavailablePayoutPaymentClient.getStatementBrief는 503 settlement-dependency-unavailable이다', async () => {
    await expect(new UnavailablePayoutPaymentClient().getStatementBrief(STATEMENT)).rejects.toMatchObject({
      status: 503,
      type: 'settlement-dependency-unavailable',
    });
  });

  test('F-06-3 S3 ⑫ settlements 의존성이 없으면 PayoutApprovals.statementBrief는 503이고 0원을 만들지 않는다', async () => {
    const approvals = new PayoutApprovals({
      store: new MemoryPayoutApprovalStore(),
      payments: new UnavailablePayoutPaymentClient(),
      reauth: new TestReauth(),
      clock: fakeClock({ now: NOW }),
    });
    await expect(approvals.statementBrief(STATEMENT, { accountId: randomUUID(), sessionId: randomUUID(), role: 'commander' })).rejects.toMatchObject({
      status: 503,
      type: expect.stringContaining('settlement-dependency-unavailable'),
    });
  });
});
