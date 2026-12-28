// J-T35 ⑪ CS 처리함 '정산 이의' 건의 상세와 기각 뒤 건 닫기(d5 §7.6 '정산 이의', openapi CsCaseDetail.statementDispute, settlement §4.2·§9).
import 'reflect-metadata';
import { createExternalHttpClient, createService, fakeClock, ProblemError } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { HttpStatementDisputes, type StatementDispute, type StatementDisputes } from '../src/modules/cases/index.js';
import { UnavailablePayoutPaymentClient } from '../src/modules/payouts/index.js';
import { FakeSettlementPayments } from './settlement-flow-support.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-11-19T06:00:00.000Z');
const disputeOf = (statementId: string, over: Partial<StatementDispute> = {}): StatementDispute => ({
  statementId,
  kind: 'EVENT',
  eventId: randomUUID(),
  periodStart: null,
  periodEnd: null,
  grossAmount: 30_000_000,
  refundAmount: 2_000_000,
  commissionAmount: 2_800_000,
  commissionVat: 280_000,
  offsetAmount: 0,
  payoutAmount: 24_920_000,
  status: 'DISPUTED',
  disputeDueAt: '2026-11-20T01:00:00.000Z',
  disputeId: randomUUID(),
  disputeReasonCode: 'COMMISSION',
  disputeDetail: '수수료율이 계약과 다릅니다',
  disputedAt: '2026-11-18T02:00:00.000Z',
  disputeResult: null,
  ...over,
});

class FakeStatementDisputes implements StatementDisputes {
  readonly rows = new Map<string, StatementDispute>();
  isDown = false;
  async find(statementId: string): Promise<StatementDispute | undefined> {
    if (this.isDown) throw new Error('payment-svc에 닿지 못했다');
    return this.rows.get(statementId);
  }
}

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
  vi.unstubAllGlobals();
});

async function openDisputeCase() {
  const identity = new FakeIdentity();
  const disputes = new FakeStatementDisputes();
  const payments = new FakeSettlementPayments();
  const svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, statementDisputes: disputes, payouts: { payments: new UnavailablePayoutPaymentClient(), settlementPayments: payments } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
  close = () => svc.close();
  const statementId = randomUUID();
  const json = { 'content-type': 'application/json' };
  const opened = await svc.http.inject({ method: 'POST', url: '/internal/v1/cs-cases', headers: json, payload: JSON.stringify({ eventKey: randomUUID(), kind: 'STATEMENT_DISPUTE', sourceId: statementId, category: 'SETTLEMENT', createdAt: new Date(NOW).toISOString() }) });
  const { caseId } = JSON.parse(opened.payload) as { caseId: string };
  const read = async (role: 'cs_agent' | 'cs_lead' | 'operator') => {
    const res = await svc.http.inject({ method: 'GET', url: `/v1/ops/cases/${caseId}`, headers: identity.ops(role) });
    expect(res.statusCode, res.payload).toBe(200);
    return JSON.parse(res.payload) as Record<string, unknown>;
  };
  const dismiss = () => svc.http.inject({ method: 'POST', url: `/v1/ops/settlements/${statementId}/dispute-dismissal`, headers: { ...identity.ops('cs_lead'), ...json }, payload: JSON.stringify({ reason: '계약서와 같습니다' }) });
  return { disputes, payments, statementId, read, dismiss };
}

describe('J-T35 ⑪ 정산 이의 건의 상세', () => {
  test('J-T35 ⑪ 상세에 정산서의 금액 항목과 이의 내용·이의 ID가 실린다', async () => {
    const f = await openDisputeCase();
    const dispute = disputeOf(f.statementId);
    f.disputes.rows.set(f.statementId, dispute);
    for (const role of ['cs_agent', 'cs_lead', 'operator'] as const) expect((await f.read(role)).statementDispute, role).toStrictEqual(dispute);
  });

  test('J-T35 ⑪ payment에 닿지 못하거나 이의를 찾지 못하면 상세는 열리고 칸만 null이다', async () => {
    const f = await openDisputeCase();
    expect((await f.read('cs_lead')).statementDispute).toBeNull();
    f.disputes.isDown = true;
    expect((await f.read('cs_lead')).statementDispute).toBeNull();
  });

  test('J-T35 ⑪ 기각하면 그 정산서의 열린 건이 해결로 닫히고, 기각 사유의 원문은 건에 남지 않는다', async () => {
    const f = await openDisputeCase();
    expect((await f.dismiss()).statusCode).toBe(200);
    const closed = await f.read('cs_lead');
    expect(closed).toMatchObject({ status: 'RESOLVED', resultNote: '정산 이의를 기각하고 파트너에게 다시 알렸습니다.' });
  });

  test('J-T35 ⑪ payment가 기각을 거절하면 건은 열린 채 남는다', async () => {
    const f = await openDisputeCase();
    f.payments.failNext.dismiss = new ProblemError({ type: 'settlement-not-disputed', status: 409, title: '이의 중인 정산서가 아닙니다' });
    expect((await f.dismiss()).statusCode).toBe(409);
    expect((await f.read('cs_lead')).status).toBe('OPEN');
  });
});

describe('J-T35 ⑪(어댑터) payment 내부 이의 읽기', () => {
  const clientOf = () => new HttpStatementDisputes(createExternalHttpClient({ provider: 'payment-svc', baseUrl: 'http://payment-svc:8080', timeoutCapMs: 3_000 }), 'internal-token');
  const answer = (status: number, body: unknown) => {
    const seen: { url: string; token: string | null }[] = [];
    vi.stubGlobal('fetch', async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const req = new Request(input, init);
      seen.push({ url: req.url, token: req.headers.get('x-peaket-internal-token') });
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    });
    return seen;
  };

  test('[ASVS v5.0.0-8.2.2] J-T35 ⑪ 내부 토큰으로 읽고, payment가 결제사·계좌 칸을 더 보내도 버린다', async () => {
    const dispute = disputeOf(randomUUID());
    const seen = answer(200, { ...dispute, pg: 'TOSS', payoutAccountLast4: '1234' });
    await expect(clientOf().find(dispute.statementId)).resolves.toStrictEqual(dispute);
    expect(seen).toEqual([{ url: `http://payment-svc:8080/internal/v1/settlements/statements/${dispute.statementId}/dispute`, token: 'internal-token' }]);
  });

  test('J-T35 ⑪ 404는 없음이고, 오류나 다른 정산서의 답은 던진다', async () => {
    const statementId = randomUUID();
    answer(404, { type: 'not-found' });
    await expect(clientOf().find(statementId)).resolves.toBeUndefined();
    answer(500, {});
    await expect(clientOf().find(statementId)).rejects.toThrow();
    answer(200, disputeOf(randomUUID()));
    await expect(clientOf().find(statementId)).rejects.toThrow('다른 정산서');
  });
});
