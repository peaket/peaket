// F-03-9 점검 보고 요약 PostgreSQL 18 통합 시험(C-T60 ⑩, FR-064, internal-management-plan §4.5 '보고', ops 0047,
// 계획 docs/review/plans/F-03-9.md §5.2). 실제 마이그레이션을 적용한 DB에 점검·이상 건을 넣고, 데모 설정 서비스의 공개 경로로
// 종결(본인 건은 자기 점검(시연))한 뒤 GET …/access-reviews/{reviewId}/summary의 수가 access_finding 실제 행의 GROUP BY와 같은지 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, fakeClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DrizzleComplianceRecords } from '../src/modules/compliance/adapters/db/drizzle-compliance-records.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-11-27T05:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const identity = new FakeIdentity();
const clock = fakeClock({ now: NOW });

let container: PostgresContainer | undefined;
let db: Database;
let adminDb: pg.Client;
let svc: Awaited<ReturnType<typeof createService>>;
let records: DrizzleComplianceRecords;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-access-review-summary-it' });
  adminDb = new pg.Client({ connectionString: container.url });
  await adminDb.connect();
  records = new DrizzleComplianceRecords(db);
  svc = await createService({
    name: 'ops-svc-access-review-summary-it',
    module: AppModule.register({ database: db, nowMs: NOW, compliance: { records, demoMode: true } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close().catch(() => undefined);
  await adminDb?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  container?.stop();
});

const iso = (ms: number) => new Date(ms).toISOString();
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
const resolve = (findingId: string, who: Record<string, string>, reason: string, action: string) =>
  svc.http.inject({ method: 'POST', url: `/v1/ops/compliance/access-findings/${findingId}/resolution`, headers: { ...who, 'content-type': 'application/json' }, payload: JSON.stringify({ reason, action }) });

async function review(period: string, reviewerId: string) {
  const reviewId = randomUUID();
  await records.insertAccessReview({ reviewId, period, windowFromMs: NOW - 30 * DAY, windowToMs: NOW - DAY, reviewerId, dueAtMs: NOW + 3 * DAY, version: 1, createdAtMs: NOW - 30 * DAY, updatedAtMs: NOW - 30 * DAY });
  return reviewId;
}
async function finding(reviewId: string, rule: 'BULK_DOWNLOAD' | 'OFF_HOURS' | 'OUTSIDE_IP', subjectAccountId: string, detectedAtMs: number) {
  const findingId = randomUUID();
  await records.insertAccessFinding({ findingId, reviewId, rule, subjectAccountId, detectedAtMs, selfReviewDemo: false, version: 1, createdAtMs: detectedAtMs, updatedAtMs: detectedAtMs });
  return findingId;
}

describe('F-03-9 점검 보고 요약(PostgreSQL)', () => {
  test('C-T60 ⑩ 요약이 access_review·access_finding(self_review_demo·closed_at) 실제 행에서 나온다', async () => {
    const reviewer = identity.ops('commander');
    const other = identity.ops('commander');
    const reviewId = await review('2026-11', reviewer['x-user-id']!);
    const otherReview = await review('2026-10', reviewer['x-user-id']!);
    const bulk = await finding(reviewId, 'BULK_DOWNLOAD', randomUUID(), NOW - 5 * DAY);
    const self = await finding(reviewId, 'OFF_HOURS', reviewer['x-user-id']!, NOW - 4 * DAY);
    const open = await finding(reviewId, 'BULK_DOWNLOAD', randomUUID(), NOW - 3 * DAY);
    await finding(otherReview, 'OUTSIDE_IP', randomUUID(), NOW - 25 * DAY);

    expect((await resolve(bulk, other, '업무상 대량 내려받기로 확인', 'REPORTED')).statusCode).toBe(200);
    const selfClosed = await resolve(self, reviewer, '시연 자기 점검', 'NONE');
    expect(selfClosed.statusCode, selfClosed.payload).toBe(200);

    // DB 행 자체가 자기 점검(시연) 표시를 가졌는지 먼저 본다(요약이 다른 셈을 쓰면 아래 대조가 갈린다).
    const flags = await adminDb.query<{ id: string; self_review_demo: boolean; closed: boolean }>(
      'SELECT id::text, self_review_demo, closed_at IS NOT NULL AS closed FROM access_finding WHERE review_id = $1 ORDER BY detected_at',
      [reviewId],
    );
    expect(flags.rows).toEqual([
      { id: bulk, self_review_demo: false, closed: true },
      { id: self, self_review_demo: true, closed: true },
      { id: open, self_review_demo: false, closed: false },
    ]);

    const r = await svc.http.inject({ method: 'GET', url: `/v1/ops/compliance/access-reviews/${reviewId}/summary`, headers: reviewer });
    expect(r.statusCode, r.payload).toBe(200);
    const s = json(r);

    const total = await adminDb.query<{ total: number; closed: number; open: number; self: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE closed_at IS NOT NULL AND closed_at <= $2)::int AS closed,
              count(*) FILTER (WHERE closed_at IS NULL OR closed_at > $2)::int AS open,
              count(*) FILTER (WHERE self_review_demo AND closed_at IS NOT NULL AND closed_at <= $2)::int AS self
         FROM access_finding WHERE review_id = $1 AND detected_at <= $2`,
      [reviewId, iso(NOW)],
    );
    const t = total.rows[0]!;
    expect(s.counts).toEqual({ total: t.total, closed: t.closed, open: t.open, selfReviewDemo: t.self });
    expect(s.counts).toEqual({ total: 3, closed: 2, open: 1, selfReviewDemo: 1 });

    const byRule = await adminDb.query<{ rule: string; total: number; open: number }>(
      `SELECT rule, count(*)::int AS total, count(*) FILTER (WHERE closed_at IS NULL)::int AS open
         FROM access_finding WHERE review_id = $1 GROUP BY rule`,
      [reviewId],
    );
    const ruleRows = byRule.rows.map((x) => ({ rule: x.rule, total: x.total, open: x.open }));
    expect(s.byRule).toEqual(expect.arrayContaining(ruleRows));
    expect((s.byRule as unknown[]).length).toBe(ruleRows.length);

    const byAction = await adminDb.query<{ action: string; count: number }>(
      'SELECT action, count(*)::int AS count FROM access_finding WHERE review_id = $1 AND action IS NOT NULL GROUP BY action',
      [reviewId],
    );
    const actionRows = byAction.rows.map((x) => ({ action: x.action, count: x.count }));
    expect(s.byAction).toEqual(expect.arrayContaining(actionRows));
    expect((s.byAction as unknown[]).length).toBe(actionRows.length);

    expect(s.openFindings).toEqual([{ findingId: open, rule: 'BULK_DOWNLOAD', detectedAt: iso(NOW - 3 * DAY) }]);
    expect(s).toMatchObject({ reviewId, period: '2026-11', completedAt: null, asOf: iso(NOW), demo: true });
    // 원문(사유·대상 계정·종결한 사람)은 실제 행에 있지만 요약에는 없다
    for (const secret of ['업무상 대량 내려받기로 확인', '시연 자기 점검', reviewer['x-user-id']!, other['x-user-id']!]) expect(r.payload).not.toContain(secret);
  });
});
