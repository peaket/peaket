// 운영 콘솔의 종이 표 접수(ADR-0691, SCR-045): 권한, 재인증, 감사 기록, CS 건. purchase-svc는 같은 포트의 대역이다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { type AdminAuthz, createService, type ExternalHttpClient, ProblemError } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { type BoxOfficeClaims, HttpBoxOfficeClaims, type PaperTicket, type PaperTicketCompensation } from '../src/modules/paper-tickets/index.js';

const TICKET = '0194f065-0000-7000-8000-00000000a001';
const COMPENSATION = '0194f065-0000-7000-8000-00000000b001';
const AGENT = '0194f065-0000-7000-8000-00000000c001';
const RECEIPT = { amount: 100_000, paidAt: '2026-12-31T08:00:00.000Z' };
const ACCOUNT = { bankCode: '06', accountNumber: '110-123-454321', holderName: '김관객' };
const SOLD: PaperTicket = { eventId: '0194f065-0000-7000-8000-0000000000e1', seatLabel: 'R구역 1열 1번', tierName: 'R석', ticketsInSale: 2, saleStatus: 'SOLD', claims: ['POSTPONEMENT_REFUND'] };

class ClaimsDouble implements BoxOfficeClaims {
  readonly calls: { method: string; by?: string }[] = [];
  compensation: PaperTicketCompensation = { compensationId: COMPENSATION, amount: 10_000, status: 'ACCOUNT_PENDING' };
  async look(): Promise<PaperTicket> {
    this.calls.push({ method: 'look' });
    return SOLD;
  }
  async refundPostponed(q: Parameters<BoxOfficeClaims['refundPostponed']>[0]): Promise<PaperTicket> {
    this.calls.push({ method: 'refund', by: q.receivedBy });
    return { ...SOLD, saleStatus: 'CANCELED', cancellation: { reason: 'EVENT_POSTPONED', refundStatus: 'DONE' }, claims: [] };
  }
  async claimCompensation(q: Parameters<BoxOfficeClaims['claimCompensation']>[0]): Promise<PaperTicketCompensation> {
    this.calls.push({ method: 'claim', by: q.receivedBy });
    return this.compensation;
  }
  async sendCompensation(q: Parameters<BoxOfficeClaims['sendCompensation']>[0]): Promise<PaperTicketCompensation> {
    this.calls.push({ method: 'send', by: q.sentBy });
    return { ...this.compensation, status: 'REQUESTED', accountLast4: '4321' };
  }
}

async function stage() {
  const claims = new ClaimsDouble();
  const auditChain = new MemoryAuditChain();
  let role: NonNullable<AdminAuthz['role']> = 'cs_agent';
  let factors = ['password', 'passkey'];
  const reauth = {
    verify: async (token: string | undefined) => {
      if (token !== 'reauth') throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
      return { accountId: AGENT, factors };
    },
  };
  const svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, auditChain, boxOfficeClaims: claims, approvals: { reauth } }),
    adminAuthz: { getAdminAuthz: async () => ({ valid: true, role }) },
    env: { PEAKET_ENV: 'ci' },
    logDestination: new Writable({ write: (_c, _e, cb) => cb() }),
  });
  const call = async (method: 'GET' | 'POST', url: string, body?: object, headers: Record<string, string> = {}) => {
    const r = await svc.http.inject({ method, url, headers: { 'x-user-id': AGENT, 'x-session-id': `s-${role}`, 'x-user-aud': 'ops', ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, ...(body ? { payload: JSON.stringify(body) } : {}) });
    return { status: r.statusCode, body: JSON.parse(r.payload) as Record<string, unknown>, cacheControl: r.headers['cache-control'] };
  };
  return { claims, auditChain, call, as: (next: typeof role) => void (role = next), withoutPasskey: () => void (factors = ['password']), close: () => svc.close() };
}

let s: Awaited<ReturnType<typeof stage>>;
beforeEach(async () => {
  s = await stage();
}, 60_000);
afterEach(async () => {
  await s.close();
});

const TICKETS = `/v1/ops/paper-tickets/${TICKET}`;
const ACCOUNT_URL = `/v1/ops/paper-ticket-compensations/${COMPENSATION}/account`;

describe('종이 표 접수', () => {
  test('BX-T18 ⑤ [ASVS v5.0.0-8.2.1] 표 찾기와 접수는 CS만 하고, 계좌는 CS 책임자만 넣는다', async () => {
    expect(await s.call('GET', TICKETS)).toMatchObject({ status: 200, body: SOLD, cacheControl: 'no-store' });
    expect((await s.call('POST', ACCOUNT_URL, ACCOUNT, { 'x-reauth-token': 'reauth' })).status).toBe(403);
    for (const role of ['viewer', 'operator', 'commander'] as const) {
      s.as(role);
      expect((await s.call('GET', TICKETS)).status, role).toBe(403);
      expect((await s.call('POST', `${TICKETS}/postponement-refunds`, { receipt: RECEIPT })).status, role).toBe(403);
    }
    expect(s.claims.calls).toEqual([{ method: 'look' }]);
  });

  test('BX-T18 ⑥ [ASVS v5.0.0-16.2.1] 환불을 맡기면 누가 어느 표를 접수했는지 감사 체인에 남는다', async () => {
    expect((await s.call('POST', `${TICKETS}/postponement-refunds`, { receipt: RECEIPT })).body).toMatchObject({ saleStatus: 'CANCELED' });
    expect(s.claims.calls).toEqual([{ method: 'refund', by: AGENT }]);
    expect(s.auditChain.entries.filter((e) => e.recordType === 'PAPER_TICKET_REFUND_REQUESTED').map((e) => [e.recordId, e.payload])).toEqual([[TICKET, { actorId: AGENT, actorRole: 'cs_agent', receiptAmount: 100_000 }]]);
  });

  test('BX-T19 ⑬ 배상을 접수하면 배상 대기 건이 하나 열린다. 다시 접수해도 하나다', async () => {
    for (let i = 0; i < 2; i += 1) expect((await s.call('POST', `${TICKETS}/compensation-claims`, { receipt: RECEIPT })).body).toEqual({ compensationId: COMPENSATION, amount: 10_000, status: 'ACCOUNT_PENDING' });
    const cases = (await s.call('GET', '/v1/ops/cases?kind=COMPENSATION_PENDING')).body.items as Record<string, unknown>[];
    expect(cases.map((c) => [c.targetRef, c.category])).toEqual([[COMPENSATION, 'WALKUP_COMPENSATION']]);
  });

  test('BX-T19 ⑭ [ASVS v5.0.0-14.2.4] 계좌는 패스키로 다시 인증해야 넣고, 감사 기록에 계좌가 없다', async () => {
    s.as('cs_lead');
    expect((await s.call('POST', ACCOUNT_URL, ACCOUNT)).status).toBe(403);
    expect((await s.call('POST', ACCOUNT_URL, ACCOUNT, { 'x-reauth-token': 'reauth' })).body).toEqual({ compensationId: COMPENSATION, amount: 10_000, status: 'REQUESTED', accountLast4: '4321' });
    s.withoutPasskey();
    expect((await s.call('POST', ACCOUNT_URL, ACCOUNT, { 'x-reauth-token': 'reauth' })).status).toBe(403);
    expect(s.claims.calls).toEqual([{ method: 'send', by: AGENT }]);
    const audits = s.auditChain.entries;
    expect(audits.map((e) => e.recordType)).toContain('PAPER_TICKET_COMPENSATION_SENT');
    expect(JSON.stringify(audits)).not.toContain('454321');
  });
});

describe('purchase-svc 매표소 경로 클라이언트', () => {
  const clientOf = (status: number, body: object) => {
    const requests: Parameters<ExternalHttpClient['request']>[0][] = [];
    const client: Pick<ExternalHttpClient, 'request'> = {
      request: async (r) => {
        requests.push(r);
        return new Response(JSON.stringify(body), { status });
      },
    };
    return { requests, claims: new HttpBoxOfficeClaims(client, 'tok') };
  };
  const problem = (name: string) => ({ type: `https://peaket.example/problems/${name}`, title: '까닭' });

  test('BX-T18 ⑦ 부르는 쪽 이름과 내부 토큰을 싣고, 표 번호는 주소에만 있다', async () => {
    const { requests, claims } = clientOf(200, SOLD);
    const receivedBy = randomUUID();
    await claims.refundPostponed({ ticketId: TICKET, receipt: RECEIPT, receivedBy });
    expect(requests[0]).toMatchObject({ path: `/internal/v1/box-office/paper-tickets/${TICKET}/postponement-refunds`, headers: { 'x-peaket-caller': 'ops-svc', 'x-peaket-internal-token': 'tok' } });
    expect(JSON.parse(String(requests[0]?.body))).toEqual({ receipt: RECEIPT, receivedBy });
  });

  test.each([
    { status: 422, name: 'paper-receipt-mismatch', expected: { slug: 'paper-receipt-mismatch', status: 422 } },
    { status: 503, name: 'compensation-transfer-unavailable', expected: { slug: 'compensation-transfer-unavailable', status: 503 } },
    { status: 403, name: 'approval-self-not-allowed', expected: { slug: 'approval-self-not-allowed', status: 403 } },
    { status: 403, name: 'forbidden', expected: { slug: 'dependency-unavailable', status: 503 } },
    { status: 500, name: 'internal', expected: { slug: 'dependency-unavailable', status: 503 } },
  ])('BX-T18 ⑧ purchase-svc의 거절을 전한다: $status $name → $expected.slug', async ({ status, name, expected }) => {
    await expect(clientOf(status, problem(name)).claims.look(TICKET)).rejects.toMatchObject(expected);
  });
});

test('BX-T17 ④ 결제 상태 불명은 매표소가 보낸 것만 받고, 건 글을 CS에게 보인다', async () => {
  const send = (category: string, sourceId: string) => s.call('POST', '/internal/v1/cs-cases', { eventKey: `k-${sourceId}`, kind: 'UNKNOWN_PAYMENT', sourceId, category, createdAt: '2026-12-31T08:00:00.000Z', detail: '끝나지 않은 판매 2건' });
  expect((await send('PAYMENT', 'order-1')).body).toEqual({ accepted: false });
  const { caseId } = (await send('WALKUP_UNSETTLED', SOLD.eventId)).body;
  expect((await s.call('GET', `/v1/ops/cases/${String(caseId)}`)).body).toMatchObject({ kind: 'UNKNOWN_PAYMENT', category: 'WALKUP_UNSETTLED', detail: '끝나지 않은 판매 2건' });
});

test('BX-T16 ⑫ 거절된 매표소 환불의 번호와 금액은 CS 책임자와 운영자에게만 보인다', async () => {
  const { caseId } = (await s.call('POST', '/internal/v1/cs-cases', { eventKey: 'walkup-refund:c:0', kind: 'REFUND_FAILED', sourceId: 'c', category: 'WALKUP_REFUND', createdAt: '2026-12-31T08:00:00.000Z', detail: '판매 번호 s' })).body;
  const detail = async () => (await s.call('GET', `/v1/ops/cases/${String(caseId)}`)).body.detail;
  expect(await detail()).toBeUndefined();
  for (const role of ['cs_lead', 'operator', 'commander'] as const) {
    s.as(role);
    expect(await detail(), role).toBe('판매 번호 s');
  }
});

