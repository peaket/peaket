// 법정 접속기록 점검 묶음의 HTTP 경계(C-T24·C-T60, FR-064, ADR-0049, internal-management-plan §4,
// openapi /v1/ops/compliance/access-reviews*). 목록·완료·이상 건 종결은 commander만이다.
// 점검 대상 본인의 종결은 403이고, 시연 데이터(demoMode)에서만 '자기 점검(시연)'으로 허용한다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryComplianceRecords } from '../src/modules/compliance/adapters/memory-compliance-records.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-11-26T03:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const identity = new FakeIdentity();

class Audit {
  readonly calls: { action: string; recordId: string; actorId: string }[] = [];
  async record() {}
  async event(input: { action: string; recordId: string; actorId: string }) {
    this.calls.push(input);
  }
}

let svc: Awaited<ReturnType<typeof createService>>;
let records: MemoryComplianceRecords;
let audit: Audit;
let reviewId: string;
let normalFindingId: string;
let selfFindingId: string;
let commander: Record<string, string>;
const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

async function harness(o: { demoMode?: boolean } = {}) {
  const clock = fakeClock({ now: NOW });
  records = new MemoryComplianceRecords();
  audit = new Audit();
  commander = identity.ops('commander');
  const other = randomUUID();
  reviewId = randomUUID();
  normalFindingId = randomUUID();
  selfFindingId = randomUUID();
  const base = { reviewId, period: '2026-11', windowFromMs: NOW - 30 * DAY, windowToMs: NOW, reviewerId: commander['x-user-id']!, dueAtMs: NOW + 4 * DAY, version: 1, createdAtMs: NOW - 30 * DAY, updatedAtMs: NOW - 30 * DAY };
  await records.insertAccessReview(base);
  await records.insertAccessFinding({ findingId: normalFindingId, reviewId, rule: 'BULK_DOWNLOAD', subjectAccountId: other, detectedAtMs: NOW - 2 * DAY, selfReviewDemo: false, version: 1, createdAtMs: NOW - 2 * DAY, updatedAtMs: NOW - 2 * DAY });
  await records.insertAccessFinding({
    findingId: selfFindingId,
    reviewId,
    rule: 'OFF_HOURS',
    subjectAccountId: commander['x-user-id']!,
    detectedAtMs: NOW - DAY,
    selfReviewDemo: false,
    version: 1,
    createdAtMs: NOW - DAY,
    updatedAtMs: NOW - DAY,
  });
  svc = await createService({
    name: 'ops-svc-compliance-access-reviews',
    module: AppModule.register({ memory: true, compliance: { records, audit, demoMode: o.demoMode === true } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);
}

const post = (url: string, who: Record<string, string>, payload?: unknown) =>
  svc.http.inject({ method: 'POST', url, headers: { ...who, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
const get = (url: string, who: Record<string, string>) => svc.http.inject({ method: 'GET', url, headers: who });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

describe('/v1/ops/compliance/access-reviews', () => {
  test('C-T24 ① commander가 월 정기 점검 목록(이상 건 포함)을 읽고 완료를 기록한다', async () => {
    await harness();
    const list = await get('/v1/ops/compliance/access-reviews?limit=100', commander);
    expect(list.statusCode, list.payload).toBe(200);
    expect(list.headers['cache-control']).toContain('private');
    expect(list.headers['cache-control']).toContain('no-store');
    const items = json(list).items as Record<string, unknown>[];
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ reviewId, period: '2026-11', completedAt: null });
    expect((items[0]!.findings as Record<string, unknown>[])).toHaveLength(2);

    const done = await post(`/v1/ops/compliance/access-reviews/${reviewId}/completion`, commander);
    expect(done.statusCode, done.payload).toBe(200);
    expect(json(done)).toMatchObject({ reviewId, completedAt: new Date(NOW).toISOString() });
    const again = await post(`/v1/ops/compliance/access-reviews/${reviewId}/completion`, commander);
    expect(again.statusCode).toBe(200);
    expect(json(again).completedAt).toBe(json(done).completedAt);
    expect((json(await get('/v1/ops/compliance/access-reviews', commander)).items as Record<string, unknown>[])[0]!.completedAt).toBe(new Date(NOW).toISOString());
    expect(audit.calls.map((c) => c.action)).toEqual(expect.arrayContaining(['ACCESS_REVIEW_COMPLETED']));
  });

  test('C-T60 ① 점검 대상 본인이 아닌 commander가 이상 건의 사유와 사후조치를 기록해 종결한다', async () => {
    await harness();
    const resolved = await post(`/v1/ops/compliance/access-findings/${normalFindingId}/resolution`, commander, { reason: '업무상 대량 내려받기로 확인', action: 'NONE' });
    expect(resolved.statusCode, resolved.payload).toBe(200);
    expect(json(resolved)).toMatchObject({ findingId: normalFindingId, selfReviewDemo: false, closedAt: new Date(NOW).toISOString() });
    const view = (json(await get('/v1/ops/compliance/access-reviews', commander)).items as Record<string, unknown>[])[0]!;
    const finding = (view.findings as Record<string, unknown>[]).find((f) => f.findingId === normalFindingId)!;
    expect(finding).toMatchObject({ reason: '업무상 대량 내려받기로 확인', action: 'NONE', selfReviewDemo: false });
    expect((await post(`/v1/ops/compliance/access-findings/${normalFindingId}/resolution`, commander, { reason: '다시', action: 'NONE' })).statusCode).toBe(409);
    expect(audit.calls.map((c) => c.action)).toContain('ACCESS_FINDING_RESOLVED');
  });

  test('C-T24 ② commander가 아니면 목록·완료·종결이 403이다', async () => {
    await harness();
    for (const role of ['viewer', 'operator', 'cs_agent', 'cs_lead'] as const) {
      expect((await get('/v1/ops/compliance/access-reviews', identity.ops(role))).statusCode).toBe(403);
      expect((await post(`/v1/ops/compliance/access-reviews/${reviewId}/completion`, identity.ops(role))).statusCode).toBe(403);
      expect((await post(`/v1/ops/compliance/access-findings/${normalFindingId}/resolution`, identity.ops(role), { reason: '사유', action: 'NONE' })).statusCode).toBe(403);
    }
  });

  test('C-T24 ③ AZ-T12 본인 기록의 종결은 403이고, 시연 데이터(demoMode)에서만 자기 점검(시연)으로 허용한다', async () => {
    await harness();
    const denied = await post(`/v1/ops/compliance/access-findings/${selfFindingId}/resolution`, commander, { reason: '내 기록 소명', action: 'NONE' });
    expect(denied.statusCode).toBe(403);
    expect((await records.findAccessFinding(selfFindingId))?.closedAtMs).toBeUndefined();

    await harness({ demoMode: true });
    const allowed = await post(`/v1/ops/compliance/access-findings/${selfFindingId}/resolution`, commander, { reason: '시연 자기 점검', action: 'NONE' });
    expect(allowed.statusCode, allowed.payload).toBe(200);
    expect(json(allowed).selfReviewDemo).toBe(true);
    expect((await records.findAccessFinding(selfFindingId))?.selfReviewDemo).toBe(true);
  });

  test('C-T24 ④ 없는 점검·이상 건은 404다', async () => {
    await harness();
    expect((await post(`/v1/ops/compliance/access-reviews/${randomUUID()}/completion`, commander)).statusCode).toBe(404);
    expect((await post(`/v1/ops/compliance/access-findings/${randomUUID()}/resolution`, commander, { reason: '사유', action: 'NONE' })).statusCode).toBe(404);
  });

  test('C-T24 ⑤ 사유·조치·기간 조건이 400이다', async () => {
    await harness();
    expect((await post(`/v1/ops/compliance/access-findings/${normalFindingId}/resolution`, commander, { reason: '', action: 'NONE' })).statusCode).toBe(400);
    expect((await post(`/v1/ops/compliance/access-findings/${normalFindingId}/resolution`, commander, { reason: '사유', action: 'ETC' })).statusCode).toBe(400);
    expect((await post(`/v1/ops/compliance/access-findings/${normalFindingId}/resolution`, commander, { reason: '가'.repeat(2_001), action: 'NONE' })).statusCode).toBe(400);
    expect((await get('/v1/ops/compliance/access-reviews?limit=0', commander)).statusCode).toBe(400);
    expect((await get('/v1/ops/compliance/access-reviews?limit=101', commander)).statusCode).toBe(400);
  });
});
