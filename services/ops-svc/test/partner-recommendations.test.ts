// 파트너 공연 결과의 권고와 겹쳐 볼 회차(A-T12 ②⑤⑥, A-T29, ADR-0667·0705, docs/features/analytics.md §8.4).
// 실제 createService(메모리 조립)로 관제 → 파트너의 HTTP 경계를 잇는다. 가짜는 골드 원천과 회차의 판매자뿐이다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { GetPartnerEventReportResponse } from '@peaket/contracts/openapi/partner';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { MemoryReportStore } from '../src/modules/reports/index.js';
import type { PartnerSalesGoldRow } from '../src/modules/partner-reports/index.js';
import { decisionInput, EVENT_A, EVENT_B, SECRET_DECISION, SECRET_SUMMARY, T0, triggerReport } from './decision-support.js';
import { FakeIdentity, quiet } from './support.js';

const TENANT = '0194f041-0000-7000-8000-00000000cc01';
const OTHER_TENANT = '0194f041-0000-7000-8000-00000000cc02';
const NOTE = '다음 회차에는 자동 배정을 쓰시길 권합니다.';

const goldRow = (eventId: string, over: Partial<PartnerSalesGoldRow> = {}): PartnerSalesGoldRow => ({
  eventId, soldSeats: 30, soldOutAtMs: null, byTier: [{ tier: 'R', tierName: 'R석', seatCount: 40, rank: 1, soldSeats: 30, refundedSeats: 0, salesAmount: 3_000_000, soldOutAtMs: null, soldOut: { isUnknown: false } }], salesCurve: [], refunds: { count: 0, amount: 0 },
  edition: 'OPEN', closedAtMs: T0, isQualityOk: true, seatCount: 40, stages: [{ stage: 'WANTED', count: 1 }], tierPace: [{ tier: 'R', points: [{ minuteTo: 10, soldSeats: 30 }] }], ...over,
});

let svc: Awaited<ReturnType<typeof createService>>;
let audit: MemoryAuditChain;
let gold: Map<string, PartnerSalesGoldRow>;
const identity = new FakeIdentity();
const admin = identity.partner(TENANT);
const commander = identity.ops('commander');

beforeEach(async () => {
  gold = new Map([[EVENT_A, goldRow(EVENT_A)], [EVENT_B, goldRow(EVENT_B)]]);
  audit = new MemoryAuditChain();
  const store = new MemoryReportStore();
  await store.put(triggerReport(EVENT_A, 'R1'));
  svc = await createService({
    name: 'ops-svc-partner-recommendations',
    module: AppModule.register({
      memory: true,
      nowMs: T0,
      auditChain: audit,
      reports: { store },
      partnerReports: { source: { salesReport: async (id) => gold.get(id) ?? null }, owners: { find: async (id) => ({ promoterId: id === EVENT_B ? OTHER_TENANT : TENANT }) } },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: T0 }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterEach(async () => {
  await svc?.close();
});


async function call(method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, headers: Record<string, string>, body?: object) {
  const res = await svc.http.inject({ method, url, headers: { ...headers, ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}) }, ...(body ? { payload: body } : {}) });
  return { status: res.statusCode, body: res.payload ? JSON.parse(res.payload) : undefined, raw: res.payload, headers: res.headers };
}
const recommend = async (over: Record<string, unknown> = {}): Promise<string> => {
  const r = await call('POST', '/v1/ops/decisions', commander, decisionInput({ kind: 'PARTNER_RECOMMENDATION', partnerNote: NOTE, ...over }));
  expect(r.status, r.raw).toBe(201);
  return r.body.decisionId;
};
const shown = async () => {
  const r = await call('GET', `/v1/partner/events/${EVENT_A}/report`, admin);
  expect(r.status, r.raw).toBe(200);
  expect(GetPartnerEventReportResponse.safeParse(r.body).success).toBe(true);
  return { list: r.body.partnerRecommendations as Record<string, unknown>[], raw: r.raw };
};
const answer = (id: string, headers = admin, response = 'ACCEPTED', eventId = EVENT_A) => call('PUT', `/v1/partner/events/${eventId}/recommendations/${id}`, headers, { response });

describe('A-T29 파트너 권고', () => {
  test('A-T29 ① 파트너에게 보일 글이 있는 권고만 보이고 결정 본문·분석 요약·규칙 수치는 응답에 없다 [ASVS v5.0.0-8.2.3]', async () => {
    const id = await recommend();
    await recommend({ partnerNote: undefined });
    const { list, raw } = await shown();
    expect(list).toEqual([{ recommendationId: id, note: NOTE, recommendedAt: new Date(T0).toISOString() }]);
    for (const secret of [SECRET_DECISION, SECRET_SUMMARY, '>=0.93', 'POL-040']) expect(raw).not.toContain(secret);
  });

  test('A-T29 ① 파트너에게 보일 글은 파트너 권고에만 붙고 500자까지다', async () => {
    expect((await call('POST', '/v1/ops/decisions', commander, decisionInput({ partnerNote: NOTE }))).status).toBe(400);
    expect((await call('POST', '/v1/ops/decisions', commander, decisionInput({ kind: 'PARTNER_RECOMMENDATION', partnerNote: '가'.repeat(501) }))).status).toBe(400);
  });

  test('A-T29 ② 관리자의 답은 결정 기록에 남고 누가 답했는지는 감사에 남는다. 실무자는 403이고 같은 답은 다시 적지 않는다 [ASVS v5.0.0-8.2.1]', async () => {
    const id = await recommend();
    expect((await answer(id, identity.partner(TENANT, 'partner_member'))).status).toBe(403);
    const ok = await answer(id);
    expect(ok.status, ok.raw).toBe(200);
    expect(ok.body).toMatchObject({ recommendationId: id, response: 'ACCEPTED', respondedAt: new Date(T0).toISOString() });
    expect((await answer(id)).status).toBe(200);
    expect((await call('GET', `/v1/ops/decisions/${id}`, commander)).body).toMatchObject({ partnerResponse: 'ACCEPTED', status: 'AWAITING_CHECK' });
    const updates = audit.entries.filter((e) => e.recordType === 'DECISION_RECORD_UPDATED');
    expect(updates).toHaveLength(1);
    expect(updates[0]!.payload).toMatchObject({ changed: ['partnerResponse'], role: 'partner_admin' });
  });

  test('A-T29 ③ 철회한 권고는 파트너 화면에서 사라지고 답할 수 없다. 확인이 끝난 권고의 답은 409다', async () => {
    const [withdrawn, checked] = [await recommend(), await recommend()];
    const change = (id: string, body: object) => call('PATCH', `/v1/ops/decisions/${id}`, { ...commander, 'if-match': '"1"' }, body);
    expect((await change(withdrawn, { status: 'WITHDRAWN' })).status).toBe(200);
    expect((await change(checked, { checkResult: 'MET' })).status).toBe(200);
    expect((await shown()).list.map((r) => r.recommendationId)).toEqual([checked]);
    expect((await answer(withdrawn)).status).toBe(404);
    expect((await answer(checked)).status).toBe(409);
  });

  test('A-T29 ④ 다른 파트너는 권고를 읽지도 답하지도 못하고, 다른 회차의 번호로 답하면 404다 [ASVS v5.0.0-8.2.2]', async () => {
    const id = await recommend();
    const other = identity.partner(OTHER_TENANT);
    expect((await call('GET', `/v1/partner/events/${EVENT_A}/report`, other)).status).toBe(403);
    expect((await answer(id, other)).status).toBe(403);
    expect((await answer(id, other, 'ACCEPTED', EVENT_B)).status).toBe(404);
    expect((await shown()).list[0]).not.toHaveProperty('response');
  });
});

describe('A-T12 공연 결과의 판과 겹쳐 보기', () => {
  test('A-T12 ⑤ 품질 검사에 걸린 판은 열리지 않고 까닭을 말하지 않는다', async () => {
    gold.set(EVENT_A, goldRow(EVENT_A, { isQualityOk: false }));
    const r = await call('GET', `/v1/partner/events/${EVENT_A}/report`, admin);
    expect(r.status).toBe(404);
    expect(r.body.type).toMatch(/\/sales-report-not-ready$/);
    expect(r.raw).not.toMatch(/품질|quality/);
  });

  test('A-T12 ⑥ 겹쳐 볼 회차도 같은 파트너의 것만 준다 [ASVS v5.0.0-8.2.2]', async () => {
    const own = await call('GET', `/v1/partner/events/${EVENT_A}/report-pace`, admin);
    expect(own.status, own.raw).toBe(200);
    expect(own.body).toEqual({ eventId: EVENT_A, seatCount: 40, closedAt: new Date(T0).toISOString(), tierPace: [{ tier: 'R', tierName: 'R석', seatCount: 40, isSoldOutUnknown: false, points: [{ minuteTo: 10, soldSeats: 30 }] }] });
    expect((await call('GET', `/v1/partner/events/${EVENT_B}/report-pace`, admin)).status).toBe(403);
  });
});
