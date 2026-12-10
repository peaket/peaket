// 접속기록 월 점검의 '점검 보고 요약' 읽기 경로(F-03-9, C-T60 ④~⑨, FR-064, internal-management-plan §4.3 1·§4.5 '보고',
// 계획 docs/review/plans/F-03-9.md §3.2·§4.1·§5.1). GET /v1/ops/compliance/access-reviews/{reviewId}/summary는 commander만이다.
// 요약은 저장하지 않고 읽을 때 센다. 완료한 점검은 완료 시각, 아니면 지금이 기준 시각(asOf)이다.
// 자기 점검(시연)은 데모 환경에서 점검 대상 본인이 종결한 건(selfReviewDemo)이고 요약에 따로 남는다.
// 요약에는 사유·대상 계정·종결한 사람 같은 원문이 없다.
// 이상 건 종결·점검 완료는 기존 공개 경로(…/resolution·…/completion)로 하고, 점검·이상 건 준비만 짝 가짜 저장소(MemoryComplianceRecords)에 넣는다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryComplianceRecords } from '../src/modules/compliance/adapters/memory-compliance-records.js';
import type { AccessFindingRule } from '../src/modules/compliance/domain/access-review.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-11-27T05:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();
const identity = new FakeIdentity();

class Audit {
  async record() {}
  async event() {}
}

type Who = Record<string, string>;
type Svc = Awaited<ReturnType<typeof createService>>;
const opened: Svc[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

/** 시험마다 새 무대: 점검자 commander 하나와 점검 하나(이상 건은 시험이 넣는다). */
async function harness(o: { demoMode?: boolean } = {}) {
  const clock = fakeClock({ now: NOW });
  const records = new MemoryComplianceRecords();
  const reviewer = identity.ops('commander');
  const svc = await createService({
    name: 'ops-svc-access-review-summary',
    module: AppModule.register({ memory: true, compliance: { records, audit: new Audit(), demoMode: o.demoMode === true } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);

  async function review(period = '2026-11', reviewerId = reviewer['x-user-id']!) {
    const reviewId = randomUUID();
    await records.insertAccessReview({
      reviewId,
      period,
      windowFromMs: NOW - 30 * DAY,
      windowToMs: NOW - DAY,
      reviewerId,
      dueAtMs: NOW + 3 * DAY,
      version: 1,
      createdAtMs: NOW - 30 * DAY,
      updatedAtMs: NOW - 30 * DAY,
    });
    return reviewId;
  }
  async function finding(reviewId: string, rule: AccessFindingRule, subjectAccountId: string, detectedAtMs: number) {
    const findingId = randomUUID();
    await records.insertAccessFinding({
      findingId,
      reviewId,
      rule,
      subjectAccountId,
      detectedAtMs,
      selfReviewDemo: false,
      version: 1,
      createdAtMs: detectedAtMs,
      updatedAtMs: detectedAtMs,
    });
    return findingId;
  }
  const post = (url: string, who: Who, payload?: unknown) =>
    svc.http.inject({ method: 'POST', url, headers: { ...who, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const resolve = (findingId: string, who: Who, reason: string, action: string) => post(`/v1/ops/compliance/access-findings/${findingId}/resolution`, who, { reason, action });
  const complete = (reviewId: string, who: Who) => post(`/v1/ops/compliance/access-reviews/${reviewId}/completion`, who);
  const summary = (reviewId: string, who: Who = reviewer) => svc.http.inject({ method: 'GET', url: `/v1/ops/compliance/access-reviews/${reviewId}/summary`, headers: who });
  return { clock, records, reviewer, review, finding, resolve, complete, summary };
}

const body = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
/** 200을 먼저 단언하고 본문을 돌려준다(경로가 없으면 여기서 404로 실패한다). */
const ok = (r: { statusCode: number; payload: string }) => {
  expect(r.statusCode, r.payload).toBe(200);
  return body(r);
};

describe('GET /v1/ops/compliance/access-reviews/{reviewId}/summary', () => {
  test('C-T60 ④ 데모 환경 점검 보고 요약: 수·규칙별·조치별·열린 건과 자기 점검(시연) 1건', async () => {
    const h = await harness({ demoMode: true });
    const other = identity.ops('commander');
    const reviewId = await h.review();
    const bulkClosed = await h.finding(reviewId, 'BULK_DOWNLOAD', randomUUID(), NOW - 5 * DAY);
    const selfOff = await h.finding(reviewId, 'OFF_HOURS', h.reviewer['x-user-id']!, NOW - 4 * DAY);
    const bulkOpen = await h.finding(reviewId, 'BULK_DOWNLOAD', randomUUID(), NOW - 3 * DAY);
    // 남이 대상인 건을 다른 commander가 종결, 점검자 본인이 대상인 건을 본인이 종결(데모라 자기 점검(시연)).
    expect((await h.resolve(bulkClosed, other, '업무상 대량 내려받기로 확인', 'REPORTED')).statusCode).toBe(200);
    const self = await h.resolve(selfOff, h.reviewer, '시연 자기 점검', 'NONE');
    expect(self.statusCode, self.payload).toBe(200);
    expect(body(self).selfReviewDemo).toBe(true);

    const r = await h.summary(reviewId);
    expect(r.statusCode, r.payload).toBe(200);
    expect(body(r)).toEqual({
      reviewId,
      period: '2026-11',
      windowFrom: iso(NOW - 30 * DAY),
      windowTo: iso(NOW - DAY),
      dueAt: iso(NOW + 3 * DAY),
      completedAt: null,
      asOf: iso(NOW),
      demo: true,
      counts: { total: 3, closed: 2, open: 1, selfReviewDemo: 1 },
      // 규칙·조치 순서는 도메인 목록 차례, 0인 줄은 뺀다(계획 §3.2)
      byRule: [
        { rule: 'BULK_DOWNLOAD', total: 2, open: 1 },
        { rule: 'OFF_HOURS', total: 1, open: 0 },
      ],
      byAction: [
        { action: 'NONE', count: 1 },
        { action: 'REPORTED', count: 1 },
      ],
      openFindings: [{ findingId: bulkOpen, rule: 'BULK_DOWNLOAD', detectedAt: iso(NOW - 3 * DAY) }],
    });
  });

  test('C-T60 ⑤ 요약에 사유·대상 계정·종결한 사람이 없고 캐시하지 않는다', async () => {
    const h = await harness({ demoMode: true });
    const closer = identity.ops('commander');
    const reviewId = await h.review();
    const subjectA = randomUUID();
    const subjectB = randomUUID();
    const closedId = await h.finding(reviewId, 'OUTSIDE_IP', subjectA, NOW - 6 * DAY);
    await h.finding(reviewId, 'REPEAT_DOWNLOAD', subjectB, NOW - 2 * DAY);
    await h.finding(reviewId, 'OUT_OF_SCOPE', subjectB, NOW - DAY);
    const selfId = await h.finding(reviewId, 'MANUAL_REVIEW', h.reviewer['x-user-id']!, NOW - 4 * DAY);
    const reasonA = '해외 출장 중 접속으로 확인함-원문표시';
    const reasonSelf = '시연 본인 소명-원문표시';
    expect((await h.resolve(closedId, closer, reasonA, 'ACCESS_REVOKED')).statusCode).toBe(200);
    expect((await h.resolve(selfId, h.reviewer, reasonSelf, 'NONE')).statusCode).toBe(200);

    const r = await h.summary(reviewId);
    expect(r.statusCode, r.payload).toBe(200);
    expect(r.headers['cache-control']).toContain('no-store');
    expect(r.headers['cache-control']).toContain('private');
    for (const secret of [reasonA, reasonSelf, subjectA, subjectB, closer['x-user-id']!, h.reviewer['x-user-id']!]) {
      expect(r.payload, `요약 응답에 원문 '${secret}'가 있다`).not.toContain(secret);
    }
    const s = body(r);
    expect(Object.keys(s).sort()).toEqual(['asOf', 'byAction', 'byRule', 'completedAt', 'counts', 'demo', 'dueAt', 'openFindings', 'period', 'reviewId', 'windowFrom', 'windowTo']);
    const open = s.openFindings as Record<string, unknown>[];
    expect(open).toHaveLength(2);
    for (const f of open) expect(Object.keys(f).sort()).toEqual(['detectedAt', 'findingId', 'rule']);
    // 열린 건은 탐지 시각 오름차순
    expect(open.map((f) => f.rule)).toEqual(['REPEAT_DOWNLOAD', 'OUT_OF_SCOPE']);
    expect(s.counts).toEqual({ total: 4, closed: 2, open: 2, selfReviewDemo: 1 });
  });

  test('C-T60 ⑥ 운영 설정 요약: 자기 점검(시연) 0, 본인 건은 403 뒤 열린 건', async () => {
    const h = await harness({ demoMode: false });
    const reviewId = await h.review();
    const selfId = await h.finding(reviewId, 'OFF_HOURS', h.reviewer['x-user-id']!, NOW - 2 * DAY);
    expect((await h.resolve(selfId, h.reviewer, '내 기록 소명', 'NONE')).statusCode).toBe(403);

    const r = await h.summary(reviewId);
    expect(r.statusCode, r.payload).toBe(200);
    const s = body(r);
    expect(s.demo).toBe(false);
    expect(s.counts).toEqual({ total: 1, closed: 0, open: 1, selfReviewDemo: 0 });
    expect(s.byRule).toEqual([{ rule: 'OFF_HOURS', total: 1, open: 1 }]);
    expect(s.byAction).toEqual([]);
    expect(s.openFindings).toEqual([{ findingId: selfId, rule: 'OFF_HOURS', detectedAt: iso(NOW - 2 * DAY) }]);
  });

  test('C-T60 ⑦ 완료한 점검은 완료 시각 기준: 완료 뒤 종결한 건은 열린 건, 완료 뒤 탐지한 건은 빠지고 다시 읽어도 같다', async () => {
    const h = await harness();
    const closer = identity.ops('commander');
    const reviewId = await h.review();
    const early = await h.finding(reviewId, 'BULK_DOWNLOAD', randomUUID(), NOW - 5 * DAY);
    const late = await h.finding(reviewId, 'OFF_HOURS', randomUUID(), NOW - 4 * DAY);
    expect((await h.resolve(early, closer, '업무상 확인', 'NONE')).statusCode).toBe(200);

    // 미완료 점검의 기준 시각은 서버 시계의 지금
    const before = ok(await h.summary(reviewId));
    expect(before.completedAt).toBeNull();
    expect(before.asOf).toBe(iso(NOW));

    expect((await h.complete(reviewId, h.reviewer)).statusCode).toBe(200);
    const atCompletion = await h.summary(reviewId);
    expect(atCompletion.statusCode, atCompletion.payload).toBe(200);
    const done = body(atCompletion);
    expect(done.completedAt).toBe(iso(NOW));
    expect(done.asOf).toBe(iso(NOW));
    expect(done.counts).toEqual({ total: 2, closed: 1, open: 1, selfReviewDemo: 0 });

    // 하루 뒤: 열린 건을 종결하고, 같은 점검에 완료 뒤 탐지한 건을 넣는다
    h.clock.advance(DAY);
    expect((await h.resolve(late, closer, '다음 달로 넘겨 확인', 'RECALLED')).statusCode).toBe(200);
    await h.finding(reviewId, 'OUTSIDE_IP', randomUUID(), NOW + DAY / 2);

    const again = ok(await h.summary(reviewId));
    expect(again.asOf).toBe(iso(NOW));
    expect(again.counts).toEqual({ total: 2, closed: 1, open: 1, selfReviewDemo: 0 });
    expect(again.byRule).toEqual([
      { rule: 'BULK_DOWNLOAD', total: 1, open: 0 },
      { rule: 'OFF_HOURS', total: 1, open: 1 },
    ]);
    expect(again.byAction).toEqual([{ action: 'NONE', count: 1 }]);
    expect(again.openFindings).toEqual([{ findingId: late, rule: 'OFF_HOURS', detectedAt: iso(NOW - 4 * DAY) }]);
    expect(again).toEqual(done);
  });

  test('C-T60 ⑧ 시연 수는 표시 칸으로만 센다: 데모에서 점검자가 남의 건을 닫으면 시연이 아니다', async () => {
    const h = await harness({ demoMode: true });
    const reviewId = await h.review();
    const others = await h.finding(reviewId, 'INV_EXPORT_VOLUME', randomUUID(), NOW - 2 * DAY);
    const closed = await h.resolve(others, h.reviewer, '수사 협조 건수 확인', 'NONE');
    expect(closed.statusCode, closed.payload).toBe(200);
    expect(body(closed).selfReviewDemo).toBe(false);

    const s = ok(await h.summary(reviewId));
    expect(s.demo).toBe(true);
    expect(s.counts).toEqual({ total: 1, closed: 1, open: 0, selfReviewDemo: 0 });
    expect(s.openFindings).toEqual([]);
  });

  test('C-T60 ⑨ commander만, 없는 점검은 404, 다른 점검의 이상 건은 섞이지 않는다', async () => {
    const h = await harness();
    const closer = identity.ops('commander');
    const october = await h.review('2026-10');
    const november = await h.review('2026-11');
    const oct1 = await h.finding(october, 'REPEAT_DOWNLOAD', randomUUID(), NOW - 20 * DAY);
    await h.finding(october, 'REPEAT_DOWNLOAD', randomUUID(), NOW - 19 * DAY);
    await h.finding(october, 'INV_CASE_VOLUME', randomUUID(), NOW - 18 * DAY);
    const nov1 = await h.finding(november, 'OUTSIDE_IP', randomUUID(), NOW - 2 * DAY);
    expect((await h.resolve(oct1, closer, '확인', 'DELETED')).statusCode).toBe(200);

    for (const role of ['viewer', 'operator', 'cs_agent', 'cs_lead'] as const) {
      expect((await h.summary(november, identity.ops(role))).statusCode, role).toBe(403);
    }
    // 점검자가 아닌 다른 commander도 읽는다(권한은 역할로만 가른다)
    expect((await h.summary(november, closer)).statusCode).toBe(200);
    expect((await h.summary(randomUUID())).statusCode).toBe(404);
    expect((await h.summary('not-a-review-id')).statusCode).toBe(404);

    const oct = ok(await h.summary(october));
    expect(oct.period).toBe('2026-10');
    expect(oct.counts).toEqual({ total: 3, closed: 1, open: 2, selfReviewDemo: 0 });
    expect(oct.byRule).toEqual([
      { rule: 'REPEAT_DOWNLOAD', total: 2, open: 1 },
      { rule: 'INV_CASE_VOLUME', total: 1, open: 1 },
    ]);
    expect(oct.byAction).toEqual([{ action: 'DELETED', count: 1 }]);
    const nov = ok(await h.summary(november));
    expect(nov.counts).toEqual({ total: 1, closed: 0, open: 1, selfReviewDemo: 0 });
    expect(nov.openFindings).toEqual([{ findingId: nov1, rule: 'OUTSIDE_IP', detectedAt: iso(NOW - 2 * DAY) }]);
  });
});
