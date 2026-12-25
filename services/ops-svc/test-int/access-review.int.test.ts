// OPS-275 ⑭⑰ 접속기록 하루 탐지의 근거·실행 기록·지표 집계를 실제 PostgreSQL 18(ops 0047·0050·0051·0055)에서 본다(ADR-0405).
// 실제 마이그레이션을 적용한 DB에 admin_data_access 행을 넣고, 작업이 만든 access_finding·access_finding_evidence·access_review_run을 다시 읽는다.
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, type PlatformLogger } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AccessReviewSweepJob } from '../src/jobs/access-review.js';
import { DrizzleAccessReviewStore, accessReviewPolicyFromEnv } from '../src/modules/access-review/index.js';
import { DrizzleAdminDataAccessStore, accessLogRetainUntil, type AdminDataAccessRow } from '../src/modules/audit/index.js';
import { DrizzleComplianceRecords } from '../src/modules/compliance/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2026-12-03T03:00:00.000Z'); // 12:00 KST 목요일
const ADMIN = '0194f065-0000-7000-8000-00000000ad01';
const REVIEWER = '0194f065-0000-7000-8000-00000000ad02';
const logger = { warn: () => undefined, info: () => undefined, error: () => undefined } as unknown as PlatformLogger;

let container: PostgresContainer | undefined;
let db: Database;
let admin: pg.Client;
let access: DrizzleAdminDataAccessStore;
let store: DrizzleAccessReviewStore;
let records: DrizzleComplianceRecords;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-access-review-it' });
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  access = new DrizzleAdminDataAccessStore(db);
  store = new DrizzleAccessReviewStore(db);
  records = new DrizzleComplianceRecords(db);
});
afterAll(async () => {
  await admin?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  container?.stop();
});

function row(over: Partial<AdminDataAccessRow>): AdminDataAccessRow {
  const occurredAtMs = over.occurredAtMs ?? NOW - HOUR;
  return {
    id: randomUUID(),
    adminAccountId: ADMIN,
    actorRole: 'commander',
    promoterId: null,
    action: 'DOWNLOAD',
    // 관제 계정(파트너 없음)의 내려받기라 ATTENDEE_LIST(파트너 필수)가 아닌 배송 명단으로 둔다
    targetKind: 'SHIPPING_LIST',
    eventId: '0194f065-0000-7000-8000-00000000e001',
    filter: { status: 'PAID' },
    occurredAtMs,
    reason: '업무상 명단 확인',
    targetCount: 100,
    format: 'CSV',
    sourceIp: '203.0.113.10',
    sourceService: 'ops-svc',
    recordedAtMs: occurredAtMs,
    retainUntilMs: accessLogRetainUntil(occurredAtMs),
    ...over,
  };
}

describe('OPS-275 접속기록 하루 탐지(PostgreSQL)', () => {
  test('OPS-275 ⑭ 근거 행이 실제 표에 남고, 다음 날 누적 건수로만 갱신되며, 실행 기록과 지표 집계가 맞다', async () => {
    const job = new AccessReviewSweepJob({
      access,
      records,
      reviewers: { activeReviewers: async () => [REVIEWER] },
      policy: accessReviewPolicyFromEnv({ PEAKET_ACCESS_REVIEW_WORK_SCHEDULE: JSON.stringify({ roles: { commander: ['MON-FRI 09:00-18:00'] } }), PEAKET_OPS_ALLOWED_IPS: '203.0.113.0/24' }),
      evidence: store,
      runs: store,
      runner: 'CRONJOB',
      logger,
    });
    for (const at of [NOW - 3 * HOUR, NOW - 2 * HOUR, NOW - HOUR]) await access.record(row({ occurredAtMs: at }));
    // 새벽 02:00 KST, 허용 대역 밖에서 가린 값 열람: OFF_HOURS와 OUTSIDE_IP
    await access.record(row({ action: 'VIEW_UNMASKED', targetKind: 'FAN_PROFILE', eventId: null, filter: {}, format: null, targetCount: 1, occurredAtMs: Date.parse('2026-12-02T17:00:00.000Z'), sourceIp: '198.51.100.23' }));

    // 지정 없는 조사 화면 조회 시도(ops 0105의 FRAUD_CASE): OUT_OF_SCOPE
    await access.record(row({ action: 'VIEW_UNMASKED', targetKind: 'FRAUD_CASE', eventId: null, filter: { work: 'FRAUD_CASE_GET', denied: 'FORBIDDEN' }, reason: null, format: null, targetCount: 0 }));

    const first = await job.runOnce(NOW);
    expect(first).toMatchObject({ result: 'SUCCESS', findingsCreated: 4, rulesUnconfigured: [] });
    const findings = await records.findingsOfReview(first.reviewId!);
    expect(findings.map((f) => f.rule).sort()).toEqual(['OFF_HOURS', 'OUTSIDE_IP', 'OUT_OF_SCOPE', 'REPEAT_DOWNLOAD']);
    const repeat = findings.find((f) => f.rule === 'REPEAT_DOWNLOAD')!;
    const outside = findings.find((f) => f.rule === 'OUTSIDE_IP')!;

    expect(await store.evidenceOf(repeat.findingId)).toMatchObject({ rule: 'REPEAT_DOWNLOAD', accessCount: 3, targetCountTotal: 300, kstHours: [], sourceNetworks: [] });
    expect(await store.evidenceOf(outside.findingId)).toMatchObject({ rule: 'OUTSIDE_IP', accessCount: 1, sourceNetworks: ['198.51.100.0/24'], kstHours: [] });
    // 접속지 원문은 근거 표 어디에도 없다
    const { rows: raw } = await admin.query('select row_to_json(e)::text as j from access_finding_evidence e');
    expect(raw.map((r: { j: string }) => r.j).join('')).not.toContain('198.51.100.23');

    // 다음 날: 네 번째 내려받기로 근거가 4건이 된다. 더 작은 값으로는 줄지 않는다
    await access.record(row({ occurredAtMs: NOW + HOUR }));
    const next = await job.runOnce(NOW + 20 * HOUR);
    expect(next).toMatchObject({ findingsCreated: 0, findingsSkipped: 4 });
    expect(await store.evidenceOf(repeat.findingId)).toMatchObject({ accessCount: 4, targetCountTotal: 400, lastOccurredAtMs: NOW + HOUR });
    await store.upsertEvidence({ ...(await store.evidenceOf(repeat.findingId))!, accessCount: 2, accessIds: [(await store.evidenceOf(repeat.findingId))!.accessIds[0]!] });
    expect((await store.evidenceOf(repeat.findingId))!.accessCount).toBe(4);

    const { rows: runs } = await admin.query("select runner, result, reason, period, findings_created, rules_unconfigured from access_review_run order by finished_at");
    expect(runs).toEqual([
      { runner: 'CRONJOB', result: 'SUCCESS', reason: null, period: '2026-12', findings_created: 4, rules_unconfigured: [] },
      { runner: 'CRONJOB', result: 'SUCCESS', reason: null, period: '2026-12', findings_created: 0, rules_unconfigured: [] },
    ]);

    const snap = await store.snapshot(NOW + 20 * HOUR);
    expect(snap.overdue).toBe(false);
    expect(snap.runs).toEqual({ SUCCESS: 2, FAILURE: 0, SKIPPED: 0 });
    expect(snap.lastSuccessAtMs).toBe(NOW + 20 * HOUR);
    expect(snap.findings.find((f) => f.rule === 'OFF_HOURS')).toEqual({ rule: 'OFF_HOURS', total: 1, open: 1 });
    expect(snap.findings.find((f) => f.rule === 'BULK_DOWNLOAD')).toEqual({ rule: 'BULK_DOWNLOAD', total: 0, open: 0 });
    // 말일(2026-12-31 23:59:59 KST)이 지나도 완료되지 않았으면 overdue
    expect((await store.snapshot(Date.parse('2027-01-01T00:00:00+09:00'))).overdue).toBe(true);
  });

  test('C-T63 ops 0105·0106 대상 종류는 FRAUD_CASE까지만 받고, 검사는 옛 줄까지 검증된 상태다', async () => {
    await expect(access.record(row({ action: 'LIST', targetKind: 'SOMETHING' as never, reason: null, format: null }))).rejects.toThrow();
    const { rows } = await admin.query("select convalidated from pg_constraint where conname = 'admin_data_access_target_kind_check'");
    expect(rows).toEqual([{ convalidated: true }]);
  });

  test('OPS-275 ⑭ 0055 제약: 근거는 이상 건에 매이고 ID 100개·시간대 0~23을 넘지 못하며, ops_app은 두 표를 지우지 못한다', async () => {
    const insert = (findingId: string, ids: string, hours = '{}') =>
      admin.query(`insert into access_finding_evidence (finding_id, rule, access_count, target_count_total, first_occurred_at, last_occurred_at, access_ids, kst_hours, updated_at)
                   values ($1, 'OFF_HOURS', 200, 0, now(), now(), $2::uuid[], $3::smallint[], now())`, [findingId, ids, hours]);
    await expect(insert(randomUUID(), `{${randomUUID()}}`)).rejects.toMatchObject({ code: '23503' });
    const { rows: [f] } = await admin.query("select id from access_finding where rule = 'OFF_HOURS' limit 1");
    await admin.query('delete from access_finding_evidence where finding_id = $1', [f.id]);
    await expect(insert(f.id, `{${Array.from({ length: 101 }, () => randomUUID()).join(',')}}`)).rejects.toMatchObject({ code: '23514' });
    await expect(insert(f.id, `{${randomUUID()}}`, '{24}')).rejects.toMatchObject({ code: '23514' });
    await expect(admin.query("insert into access_review_run (id, runner, result, started_at, finished_at) values ($1, 'CRONJOB', 'FAILURE', now(), now())", [randomUUID()])).rejects.toMatchObject({ code: '23514' });

    const priv = async (table: string, p: string) => (await admin.query('select has_table_privilege($1, $2, $3) as ok', ['ops_app', table, p])).rows[0].ok as boolean;
    expect(await priv('access_finding_evidence', 'INSERT')).toBe(true);
    expect(await priv('access_finding_evidence', 'UPDATE')).toBe(true);
    expect(await priv('access_finding_evidence', 'DELETE')).toBe(false);
    expect(await priv('access_review_run', 'INSERT')).toBe(true);
    expect(await priv('access_review_run', 'UPDATE')).toBe(false);
    expect(await priv('access_review_run', 'DELETE')).toBe(false);
  });
});
