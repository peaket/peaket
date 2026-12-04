// PRF-175-FIX FX-05 세부 2·3, FX-06 세부 2(시험 담당 claude-wave-cs-test-prf175fix, 계획 docs/review/plans/PRF-175-FIX.md §1 D5·D6·§4).
// 닫힌 주문(FAILED·EXPIRED·COMPENSATED)의 '시스템 잘못이 확인된 환불'이 승인 순간 '대상 바뀜'으로 막히지 않는지, purchase 승인 근거 JSON 짝 표
// (purchase test/fixtures/closed-order-approval-basis.json, purchase test-int/prf175fix-approval-refund.int.test.ts가 실제 답과 같은지 본다)를 답하는
// 로컬 HTTP 서버로 실제 HttpApprovalLifecyclePorts(주문 근거·대상 바뀜)를 돌려 본다(PRF-175 넘길 결함 8, 시험 리뷰 TR-01).
// 정본: payment §2 '닫힌 주문에 과금'(닫힌 셋), transfer-refund §7.2 '대상이 실제로 바뀐 경우', ADR-0400 결정 4, ADR-0423 결정 2(COMPENSATED 0원)·결정 3(대상 바뀜은 REFUNDED·CANCELED·CANCELLED만).
// 세부 3은 그 포트를 꽂은 실제 AppModule(메모리)이고 실행(executors)만 포트를 satisfies한 기록 대역이다. 세부 4는 시험 리뷰 TR-07의 대상 바뀜 목록 표다.
import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalLifecycle, HttpApprovalLifecyclePorts, type ApprovalLifecycleDeps } from '../src/modules/approvals/index.js';
import type { ApprovalReauthVerifier, ReauthAct } from '../src/modules/payouts/index.js';
import { FakeIdentity, quiet } from './support.js';

interface FixtureOrder {
  name: string;
  orderStatus: 'FAILED' | 'EXPIRED' | 'COMPENSATED';
  compensated: boolean;
  basis: Record<string, unknown> & { refundableAmount: number; orderStatus: string };
}
const FIXTURE = JSON.parse(readFileSync(fileURLToPath(new URL('../../purchase-svc/test/fixtures/closed-order-approval-basis.json', import.meta.url)), 'utf8')) as { unitPrice: number; orders: FixtureOrder[] };
const byStatus = (status: FixtureOrder['orderStatus']): FixtureOrder => FIXTURE.orders.find((o) => o.orderStatus === status)!;

const NOW = Date.parse('2026-12-04T01:00:00.000Z');
const TOKEN = 'it-internal-token';
const identity = new FakeIdentity();

/** 자리표시({orderId} 등)를 채운 근거 본문 */
const filled = (o: FixtureOrder, values: Record<string, string>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o.basis).map(([k, v]) => [k, typeof v === 'string' && /^\{\w+\}$/.test(v) ? values[v.slice(1, -1)] : v]));

/** purchase 내부 HTTP 대역이 답할 주문 근거(주문 ID → 본문) */
const served = new Map<string, Record<string, unknown>>();
const requests: { method: string; path: string; token: string | undefined }[] = [];
let server: Server;
let baseUrl: string;

/** 닫힌 주문 하나를 대역에 올린다(자리표시는 새 값으로) */
const serve = (o: FixtureOrder, patch: Record<string, unknown> = {}): { orderId: string; payer: string; body: Record<string, unknown> } => {
  const orderId = randomUUID();
  const payer = randomUUID();
  const body = { ...filled(o, { orderId, eventId: randomUUID(), payerAccountId: payer, paidAt: new Date(NOW - 2 * 3_600_000).toISOString() }), ...patch };
  served.set(orderId, body);
  return { orderId, payer, body };
};

/** 실행 호출(purchase ApprovalRefunds 경계) */
type Executors = NonNullable<ApprovalLifecycleDeps['executors']>;
const refundCalls: Parameters<Executors['refund']>[0][] = [];
const executors = {
  async refund(i: Parameters<Executors['refund']>[0]) {
    refundCalls.push(i);
    return { status: 'REFUNDED' as const, cancellationId: i.approvalId, refundAmount: i.amount };
  },
  async reclaim(): ReturnType<Executors['reclaim']> {
    throw new Error('이 시험은 양도 회수를 부르지 않는다');
  },
} satisfies Executors;

const reauthSessions = new Map<string, string>();
class TestReauth implements ApprovalReauthVerifier {
  async verify(token: string | undefined, o: { sessionId: string; act: ReauthAct }): Promise<{ accountId: string; factors: string[] }> {
    if (token !== 'approval-token' || o.act !== 'APPROVAL') throw Object.assign(new Error('reauth-required'), { type: 'reauth-required', status: 403 });
    return { accountId: reauthSessions.get(o.sessionId) ?? '', factors: ['password', 'totp'] };
  }
}

let ports: HttpApprovalLifecyclePorts;
/** 같은 어댑터를 승인 수명주기가 보는 포트 모양(ApprovalLifecycleTargets)으로 읽는다 */
let targetsPort: NonNullable<ApprovalLifecycleDeps['targets']>;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  // real-time: HttpApprovalLifecyclePorts는 purchase 주소만 받고 fetch를 주입받지 않아 로컬 HTTP 서버가 필요하다(fan-lookup-cases.test.ts와 같은 꼴) PRF-175-FIX
  server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    const token = req.headers['x-peaket-internal-token'];
    requests.push({ method: req.method ?? '', path, token: typeof token === 'string' ? token : undefined });
    const m = /^\/internal\/v1\/orders\/([0-9a-f-]{36})\/approval-basis$/.exec(path);
    const body = m ? served.get(m[1]!) : undefined;
    res.setHeader('content-type', 'application/json');
    if (req.method !== 'GET' || !body) {
      res.statusCode = 404;
      res.end(JSON.stringify({ type: 'order-not-found', status: 404 }));
      return;
    }
    res.statusCode = 200;
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  ports = new HttpApprovalLifecyclePorts(baseUrl, undefined, TOKEN, () => NOW);
  targetsPort = ports;
  svc = await createService({
    name: 'ops-svc-prf175fix-basis-ports',
    module: AppModule.register({ memory: true, approvals: { reauth: new TestReauth(), lifecycle: { targets: ports, executors } } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const post = (url: string, who: Record<string, string>, payload?: unknown) =>
  svc.http.inject({ method: 'POST', url, headers: { ...who, 'content-type': 'application/json' }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
const get = (url: string, who: Record<string, string>) => svc.http.inject({ method: 'GET', url, headers: who });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
const openChargedClosed = async (orderId: string): Promise<string> => {
  const r = await svc.http.inject({
    method: 'POST',
    url: '/internal/v1/cs-cases',
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify({ eventKey: randomUUID(), kind: 'CHARGED_ON_CLOSED_ORDER', sourceId: orderId, category: 'APPROVED', createdAt: new Date(NOW).toISOString() }),
  });
  expect(r.statusCode, r.payload).toBe(202);
  return json(r).caseId as string;
};
const approvalsOf = async (targetRef: string): Promise<Record<string, unknown>[]> => {
  const r = await get('/v1/ops/approval-requests?limit=100', identity.ops('cs_lead'));
  expect(r.statusCode, r.payload).toBe(200);
  return (json(r).items as Record<string, unknown>[]).filter((a) => a.targetRef === targetRef);
};
const approve = async (who: Record<string, string>, approvalId: string) => {
  reauthSessions.set(who['x-session-id']!, who['x-user-id']!);
  const version = Number(json(await get(`/v1/ops/approval-requests/${approvalId}`, who)).version);
  return svc.http.inject({
    method: 'POST',
    url: `/v1/ops/approval-requests/${approvalId}/approvals`,
    headers: { ...who, 'content-type': 'application/json', 'x-reauth-token': 'approval-token', 'If-Match': `"${version}"` },
    payload: '{}',
  });
};

describe('PRF-175-FIX FX-05 닫힌 주문 승인 근거 짝 표와 대상 바뀜', () => {
  test('P-T39 ④ PRF-175-FIX FX-05 세부 2 짝 표의 닫힌 주문 셋(FAILED·EXPIRED·COMPENSATED)은 실제 HttpApprovalLifecyclePorts에서 남은 환급액이 표 그대로(10,000·10,000·0)이고 대상 바뀜은 셋 모두 OK, 같은 주문이 REFUNDED면 TARGET_CHANGED다(ADR-0423 결정 2·3)', async () => {
    expect(FIXTURE.orders.map((o) => [o.orderStatus, o.basis.refundableAmount])).toEqual([
      ['FAILED', 10_000],
      ['EXPIRED', 10_000],
      ['COMPENSATED', 0],
    ]);
    const seen: [string, unknown, unknown][] = [];
    for (const o of FIXTURE.orders) {
      const { orderId, payer } = serve(o);
      const basis = await targetsPort.basis('SYSTEM_FAULT_REFUND', orderId);
      expect(basis, o.name).toMatchObject({ targetAccountId: payer, orderId, refundableAmount: o.basis.refundableAmount });
      seen.push([o.orderStatus, basis?.refundableAmount, await targetsPort.changed('SYSTEM_FAULT_REFUND', orderId, NOW)]);
    }
    expect(seen).toEqual([
      ['FAILED', 10_000, 'OK'],
      ['EXPIRED', 10_000, 'OK'],
      ['COMPENSATED', 0, 'OK'],
    ]);
    // 환급으로 끝난 주문(REFUNDED, 정본 T23·T24)은 요청 뒤 실제로 바뀐 대상이다(transfer-refund §7.2 '대상이 실제로 바뀐 경우')
    const refunded = serve(byStatus('EXPIRED'), { orderStatus: 'REFUNDED', refundableAmount: 0 });
    expect(await targetsPort.changed('SYSTEM_FAULT_REFUND', refunded.orderId, NOW)).toBe('TARGET_CHANGED');
    // 포트는 purchase 내부 경로를 내부 토큰과 함께 GET으로 부른다
    expect(requests.filter((r) => r.path === `/internal/v1/orders/${refunded.orderId}/approval-basis`)).toEqual([{ method: 'GET', path: `/internal/v1/orders/${refunded.orderId}/approval-basis`, token: TOKEN }]);
  });

  test('P-T39 ④ PRF-175-FIX FX-05 세부 3 EXPIRED 닫힌 주문 건의 시스템 잘못 환불은 요청 201 뒤 승인 수명주기 tick에도 PENDING_APPROVAL로 남고, 다른 cs_lead 1인 승인으로 실행 한 번(10,000)·DONE이다(PRF-175 넘길 결함 8, ADR-0423 결정 3)', async () => {
    const { orderId, payer } = serve(byStatus('EXPIRED'));
    const caseId = await openChargedClosed(orderId);
    const requester = identity.ops('cs_lead');
    const r = await post(`/v1/ops/cases/${caseId}/system-refund`, requester, { reason: '만료 주문에 늦은 승인' });
    expect(r.statusCode, r.payload).toBe(201);
    const approvalId = json(r).approvalId as string;
    expect(json(r)).toMatchObject({ kind: 'SYSTEM_FAULT_REFUND', targetRef: orderId, amount: 10_000, status: 'PENDING_APPROVAL' });

    await svc.app.get(ApprovalLifecycle).tick();
    expect(json(await get(`/v1/ops/approval-requests/${approvalId}`, identity.ops('cs_lead')))).toMatchObject({ status: 'PENDING_APPROVAL', closeReason: null });

    const other = identity.ops('cs_lead');
    const ok = await approve(other, approvalId);
    expect(ok.statusCode, ok.payload).toBe(200);
    expect(json(ok)).toMatchObject({ approvalId, status: 'DONE' });
    expect(refundCalls.filter((c) => c.targetRef === orderId)).toEqual([{ approvalId, kind: 'SYSTEM_FAULT_REFUND', targetRef: orderId, targetAccountId: payer, amount: 10_000, reasonText: '만료 주문에 늦은 승인' }]);
  });
});

// 시험 리뷰 TR-07: 대상 바뀜의 거부·허용 목록을 목록 밖의 값까지 양쪽으로 본다(ADR-0423 결정 3: REFUNDED·CANCELED·CANCELLED만 바뀜, architecture §8.6 '허용·거부 목록은 목록 밖의 값마다').
// 답 본문은 짝 표 EXPIRED 주문의 orderStatus만 바꾼 것이고, 주문 근거가 없는 답(404)은 짝 표에 올리지 않은 주문이다
describe('PRF-175-FIX FX-05 대상 바뀜 목록 표', () => {
  test.each([
    ['REFUNDED', 'TARGET_CHANGED'],
    ['CANCELED', 'TARGET_CHANGED'],
    ['CANCELLED', 'TARGET_CHANGED'],
    ['FAILED', 'OK'],
    ['EXPIRED', 'OK'],
    ['COMPENSATED', 'OK'],
    ['APPROVED', 'OK'],
    ['CONFIRMED', 'OK'],
  ] as const)('P-T39 ④ PRF-175-FIX FX-05 세부 4 주문 근거 orderStatus %s의 대상 바뀜은 %s다(ADR-0423 결정 3)', async (orderStatus, expected) => {
    const { orderId } = serve(byStatus('EXPIRED'), { orderStatus });
    expect(await targetsPort.changed('SYSTEM_FAULT_REFUND', orderId, NOW)).toBe(expected);
  });

  test('P-T39 ④ PRF-175-FIX FX-05 세부 4 주문 근거가 없는 답(purchase 404)의 대상 바뀜은 OK다(바뀜을 증명하지 못하면 막지 않는다, ADR-0423 결정 3)', async () => {
    const orderId = randomUUID();
    expect(await targetsPort.changed('SYSTEM_FAULT_REFUND', orderId, NOW)).toBe('OK');
    expect(requests.filter((r) => r.path === `/internal/v1/orders/${orderId}/approval-basis`)).toHaveLength(1);
  });
});

describe('PRF-175-FIX FX-06 보상 완료 주문의 늦은 과금', () => {
  test('P-T39 ④ PRF-175-FIX FX-06 세부 2 짝 표의 COMPENSATED 주문(남은 환급액 0) 건에 시스템 잘못 환불을 요청하면 409 case-nothing-to-refund이고 건은 OPEN·승인 업무 0이다(ADR-0423 결정 2)', async () => {
    const { orderId } = serve(byStatus('COMPENSATED'));
    const caseId = await openChargedClosed(orderId);
    const r = await post(`/v1/ops/cases/${caseId}/system-refund`, identity.ops('cs_lead'), { reason: '보상 뒤 늦은 과금' });
    expect([r.statusCode, json(r).type], r.payload).toEqual([409, expect.stringContaining('case-nothing-to-refund')]);
    expect(json(await get(`/v1/ops/cases/${caseId}`, identity.ops('cs_lead')))).toMatchObject({ status: 'OPEN' });
    expect(await approvalsOf(orderId)).toEqual([]);
    expect(refundCalls.filter((c) => c.targetRef === orderId)).toEqual([]);
  });
});
