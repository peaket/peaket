// 부정 예매 기록의 보존 끝 파기(docs/data.md §6, FR-044, ADR-0173 결정 7, ADR-0089, ADR-0555, ops 0091). 실제 PostgreSQL 18, 운영과 같은 역할로 돈다.
// 지우면 안 되는 행을 남기는지를 먼저 본다.
import { randomUUID } from 'node:crypto';
import { createDatabase, DATA_ERASED_TOPIC, type Database, fakeClock, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { Registry } from '@prometheus-io/client';
import { anyRef, erasureFunctionAttempts, EXPECTED_ERASURE_ATTEMPTS } from '../../../packages/platform/test-int/erasure-function.js';
import { seedRow } from '../../../packages/platform/test-int/seed-row.js';
import { recordPartition } from '../../inv-ingest/src/purge-job.js';
import { STORED_TABLES } from '../../inv-ingest/src/tables.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { FraudEventRetentionJob } from '../src/jobs/fraud-event-retention.js';
import { DrizzleFraudRestrictions, eventRecordKeepMs, FraudRetention, fraudRetentionTasks } from '../src/modules/investigations/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DAY = 86_400_000;
/** 조사 기록을 나눠 두는 환경의 회차 기록 보존 기간 */
const KEEP_MS = eventRecordKeepMs(true);
// 사건은 DB 시계로, 제한은 정비 시계로 센다. 둘이 같도록 실제 시각을 쓴다
const NOW = Date.now();
const clock = fakeClock({ now: NOW });
/** 지금부터 달력으로 3년 앞, days일 뒤 */
const threeYearsAgo = (days = 0) => {
  const d = new Date(NOW + days * DAY);
  d.setUTCFullYear(d.getUTCFullYear() - 3);
  return d;
};

let pg: PostgresContainer;
let admin: Database;
let maintenance: Database;
let app: Database;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateOps(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'fraud-retention-admin', max: 4 });
  const login = async (name: string, role: string) => {
    await admin.pool.query(`create role ${name} login password 'it' in role ${role}`);
    return createDatabase({ url: pg.urlFor(name, 'it'), applicationName: name, max: 2 });
  };
  maintenance = await login('it_fraud_maintenance', 'ops_maintenance');
  app = await login('it_fraud_app', 'ops_app');
}, 300_000);
afterAll(async () => {
  await Promise.allSettled([app?.close(), maintenance?.close(), admin?.close()]);
  pg?.stop();
});
beforeEach(async () => {
  await admin.pool.query('truncate fraud_step_baseline, fraud_rule_trial, fraud_rule_trial_cluster, fraud_case, fraud_case_event, fraud_graph_node, fraud_cluster, fraud_cluster_member, fraud_cluster_run, fraud_snapshot, evidence_bundle, evidence_custody_log, evidence_export, booking_restriction, booking_restriction_dispatch, approval_request, erasure_record cascade');
  await admin.pool.query('delete from outbox where topic = $1', [DATA_ERASED_TOPIC]);
});

interface CaseSeed {
  eventId?: string;
  row?: Record<string, unknown>;
  member?: Record<string, unknown>;
}
async function fraudCase(o: CaseSeed = {}): Promise<{ id: string; clusterId: string; eventId: string }> {
  const [id, clusterId, eventId] = [randomUUID(), randomUUID(), o.eventId ?? randomUUID()];
  await seedRow(admin, 'fraud_cluster', { id: clusterId, event_id: eventId });
  await seedRow(admin, 'fraud_cluster_member', { cluster_id: clusterId, objection_result: 'NONE', ...o.member });
  await seedRow(admin, 'fraud_case', { id, cluster_id: clusterId, event_id: eventId, status: 'ACTIONED', closed_at: threeYearsAgo(), ...o.row });
  for (const seq of [1, 2]) await seedRow(admin, 'fraud_case_event', { case_id: id, seq, kind: 'NOTE' });
  await seedRow(admin, 'fraud_graph_node', { case_id: id, kind: 'ACCOUNT', ref_value: randomUUID() });
  return { id, clusterId, eventId };
}
async function bundle(c: { id: string; eventId: string }, status: string): Promise<string> {
  const id = randomUUID();
  await seedRow(admin, 'evidence_bundle', { id, case_id: c.id, event_id: c.eventId, status });
  if (status === 'DISPOSED') {
    for (const [seq, action] of [[1, 'SEALED'], [2, 'DISPOSED']] as const) await seedRow(admin, 'evidence_custody_log', { bundle_id: id, seq, action });
    await seedRow(admin, 'evidence_export', { bundle_id: id, kind: 'PROMOTER', rows: 1 });
  }
  return id;
}
async function restriction(o: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID();
  await seedRow(admin, 'booking_restriction', { id, status: 'LIFTED', ends_at: threeYearsAgo(), ...o });
  return id;
}
const ids = async (table: string, column = 'id'): Promise<string[]> => (await admin.pool.query<{ id: string }>(`select distinct ${column}::text as id from ${table}`)).rows.map((r) => r.id).sort();
const recorded = async (target: string): Promise<string[]> =>
  (await admin.pool.query<{ payload: Buffer }>('select payload from outbox where topic = $1', [DATA_ERASED_TOPIC])).rows
    .map((r) => JSON.parse(r.payload.toString()) as { target: string; refs: string[] })
    .filter((r) => r.target === target)
    .flatMap((r) => r.refs)
    .sort();
const run = (name: string) => fraudRetentionTasks(maintenance, clock).find((t) => t.name === name)!.run();

const job = (ends: Record<string, number>) => {
  const registry = new Registry();
  const quiet = { info: () => undefined, warn: () => undefined };
  const schedule = { get: async (id: string) => (ends[id] === undefined ? undefined : { opensAtMs: 0, saleEndsAtMs: ends[id], entryOpensAtMs: 0, entryClosedAtMs: 0 }) };
  const at = fakeClock({ now: NOW });
  const j = new FraudEventRetentionJob({ store: new FraudRetention(app, at), schedule, keepMs: KEEP_MS, clock: at, logger: quiet as never, registry });
  const lastSuccess = async () => (await registry.getSingleMetric('fraud_event_retention_last_success_timestamp_seconds')!.get()).values[0]!.value;
  return { j, at, lastSuccess };
};

describe('규칙 돌려 보기의 보존', () => {
  const trial = async (requestedAt: Date, eventId = randomUUID()): Promise<string> => {
    const id = randomUUID();
    await seedRow(admin, 'fraud_rule_trial', { id, event_id: eventId, status: 'DONE', result: '{}', finished_at: requestedAt, requested_at: requestedAt, reason: '기준을 바꾸면 어떻게 되는지' });
    await seedRow(admin, 'fraud_rule_trial_cluster', { trial_id: id, position: 0, members: JSON.stringify([{ accountId: randomUUID(), ticketCount: 1, signals: [] }]) });
    return id;
  };

  test('FX-T28 ⑤ 걸린 목록은 90일이 되면 지우고 파기 기록을 남기며, 시험의 수는 2년 동안 남는다', async () => {
    const young = await trial(new Date(NOW - 90 * DAY + 60_000));
    const due = await trial(new Date(NOW - 90 * DAY));
    const old = await trial(new Date(NOW - 731 * DAY));
    const { j } = job({});
    await j.runOnce();
    expect(await ids('fraud_rule_trial_cluster', 'trial_id')).toEqual([young]);
    expect(await recorded('fraud-rule-trial-list')).toEqual([due, old].sort());
    expect(await ids('fraud_rule_trial')).toEqual([young, due, old].sort());
    await run('fraud-rule-trial-retention');
    expect(await ids('fraud_rule_trial')).toEqual([young, due].sort());
  });

  test('FX-T27 ⑦ 회차의 조사 기록을 지우는 때에는 90일 전이라도 걸린 목록과 정상 범위를 함께 지운다', async () => {
    const eventId = randomUUID();
    const id = await trial(new Date(NOW - DAY), eventId);
    await seedRow(admin, 'fraud_step_baseline', { event_id: eventId, snapshot_version: 1, step: 'ADMIT' });
    const store = new FraudRetention(app, clock);
    expect(await store.eventsWithRecords()).toEqual([eventId]);
    await store.purgeEvents([eventId]);
    expect(await store.eventsWithRecords()).toEqual([]);
    expect([await ids('fraud_rule_trial_cluster', 'trial_id'), await ids('fraud_step_baseline', 'event_id'), await ids('fraud_rule_trial')]).toEqual([[], [], [id]]);
  });
});

describe('부정 예매 사건 3년', () => {
  test('V-T32 ⑲ 진행 중이거나 증거 묶음·이의·승인·이용 제한이 끝나지 않은 사건은 3년이 지나도 남긴다', async () => {
    const keep: string[] = [];
    for (const status of ['INVESTIGATING', 'APPEAL_PENDING', 'DECISION_PENDING', 'OBJECTED']) keep.push((await fraudCase({ row: { status } })).id);
    keep.push((await fraudCase({ row: { closed_at: null } })).id);
    for (const status of ['BUILDING', 'SEALED']) {
      const c = await fraudCase();
      // 파기한 묶음이 하나 있어도 다른 묶음이 남았으면 사건과 두 묶음을 모두 남긴다
      await bundle(c, 'DISPOSED');
      await seedRow(admin, 'evidence_bundle', { case_id: c.id, status, hold_reason: 'INVESTIGATION' });
      keep.push(c.id);
    }
    keep.push((await fraudCase({ member: { objection_result: 'SUBMITTED' } })).id);
    keep.push((await fraudCase({ member: { objection_result: 'REJECTED', objection_decided_at: threeYearsAgo(1) } })).id);
    for (const status of ['PENDING_APPROVAL', 'EXECUTING', 'FAILED']) {
      const c = await fraudCase();
      await seedRow(admin, 'approval_request', { kind: 'FRAUD_ACTION', target_ref: c.id, status });
      keep.push(c.id);
    }
    const restricted = await fraudCase();
    await restriction({ fraud_case_id: restricted.id, status: 'ACTIVE', ends_at: new Date(NOW + DAY) });
    keep.push(restricted.id);

    await run('fraud-case-retention');
    expect(await ids('fraud_case')).toEqual(keep.sort());
    expect(await recorded('fraud-case')).toEqual([]);
    expect((await ids('evidence_bundle')).length).toBe(4);
    expect((await ids('evidence_custody_log', 'bundle_id')).length).toBe(2);
  });

  test('V-T32 ⑲ 3년 하루 전은 남기고 당일부터 이력·그래프 점·묶음까지 지우고, 파일을 파기한 묶음의 행과 관리 기록도 함께 지우며, 감사 사슬은 그대로다', async () => {
    const young = await fraudCase({ row: { closed_at: threeYearsAgo(1) } });
    const old = await fraudCase();
    const kept = await bundle(young, 'DISPOSED');
    await bundle(old, 'DISPOSED');
    const chain = async () => (await admin.pool.query('select count(*)::int as n, max(seq)::text as last from audit_chain')).rows;
    const before = await chain();

    await run('fraud-case-retention');
    for (const [table, column] of [['fraud_case', 'id'], ['fraud_case_event', 'case_id'], ['fraud_graph_node', 'case_id']] as const) expect(await ids(table, column), table).toEqual([young.id]);
    for (const [table, column] of [['fraud_cluster', 'id'], ['fraud_cluster_member', 'cluster_id']] as const) expect(await ids(table, column), table).toEqual([young.clusterId]);
    expect(await ids('evidence_bundle')).toEqual([kept]);
    for (const table of ['evidence_custody_log', 'evidence_export']) expect(await ids(table, 'bundle_id'), table).toEqual([kept]);
    expect(await chain()).toEqual(before);
    expect(await recorded('fraud-case')).toEqual([old.id]);
    // 다시 돌려도 더 지우거나 더 적지 않는다
    await run('fraud-case-retention');
    expect(await ids('fraud_case')).toEqual([young.id]);
    expect(await recorded('fraud-case')).toEqual([old.id]);
  });

  test('V-T32 ⑲ 한 번에 정해 둔 수만 지우고 나머지는 이어서 지운다', async () => {
    for (let i = 0; i < 3; i++) await fraudCase();
    const store = new FraudRetention(maintenance, clock);
    expect(await store.purgeCases(2)).toBe(2);
    expect((await ids('fraud_case')).length).toBe(1);
    expect(await store.purgeCases(2)).toBe(1);
    expect(await store.purgeCases(2)).toBe(0);
    await expect(maintenance.pool.query('select public.peaket_fraud_case_purge($1::uuid[])', [Array.from({ length: 1_001 }, () => randomUUID())])).rejects.toMatchObject({ code: '22023' });
  });

  test('[ASVS v5.0.0-8.2.1] V-T32 ⑲ 사건 이력은 여전히 고치거나 바로 지울 수 없고, 함수는 기한이 남은 사건을 이름으로 지정해도 지우지 않는다', async () => {
    const young = await fraudCase({ row: { closed_at: threeYearsAgo(1) } });
    const old = await fraudCase();
    // 표 주인도 고치지 못한다
    for (const id of [young.id, old.id]) await expect(admin.pool.query("update fraud_case_event set note = 'x' where case_id = $1", [id])).rejects.toThrow(/append-only/);
    await expect(admin.pool.query('delete from fraud_case_event where case_id = $1', [young.id])).rejects.toThrow(/append-only/);
    await expect(admin.pool.query('delete from fraud_case where id = $1', [young.id])).rejects.toThrow(/append-only/);
    for (const db of [app, maintenance]) await expect(db.pool.query('delete from fraud_case_event where case_id = $1', [old.id])).rejects.toMatchObject({ code: '42501' });
    // 정비 역할은 함수로만, 앱 역할은 함수도 부르지 못한다
    await expect(maintenance.pool.query('delete from fraud_case where id = $1', [old.id])).rejects.toMatchObject({ code: '42501' });
    await expect(app.pool.query('select public.peaket_fraud_case_purge($1::uuid[])', [[old.id]])).rejects.toMatchObject({ code: '42501' });
    expect((await maintenance.pool.query('select public.peaket_fraud_case_purge($1::uuid[]) as id', [[young.id, old.id]])).rows).toEqual([{ id: old.id }]);
    expect(await ids('fraud_case')).toEqual([young.id]);
  });

  test('[ASVS v5.0.0-8.2.1] V-T32 ⑲-2 관리 연속성 기록은 고칠 수 없고, 기한이 남은 사건의 것은 표 주인도 지울 수 없다', async () => {
    const id = await bundle(await fraudCase({ row: { closed_at: threeYearsAgo(1) } }), 'DISPOSED');
    await expect(admin.pool.query("update evidence_custody_log set reason = 'x' where bundle_id = $1", [id])).rejects.toThrow(/지울 수 없습니다/);
    await expect(admin.pool.query('delete from evidence_custody_log where bundle_id = $1', [id])).rejects.toThrow(/지울 수 없습니다/);
    for (const db of [app, maintenance]) await expect(db.pool.query('delete from evidence_custody_log where bundle_id = $1', [id])).rejects.toMatchObject({ code: '42501' });
    // 기한이 지난 사건이라도 역할이 바로 지울 수는 없다
    const due = await bundle(await fraudCase(), 'DISPOSED');
    for (const db of [app, maintenance]) for (const table of ['evidence_custody_log', 'evidence_export']) await expect(db.pool.query(`delete from ${table} where bundle_id = $1`, [due]), table).rejects.toMatchObject({ code: '42501' });
  });

  test('[ASVS v5.0.0-13.2.2] V-T32 ⑰ ops 정비 역할은 정해 둔 파기 기록만 Outbox에 적는다', async () => {
    const c = await maintenance.pool.connect();
    try {
      for (const target of ['fraud-case', 'booking-restriction', 'provision-ledger']) expect(await erasureFunctionAttempts(c, { clock: systemClock, service: 'ops-svc', target, ref: anyRef() }), target).toEqual(EXPECTED_ERASURE_ATTEMPTS);
    } finally {
      c.release();
    }
  });
});

describe('예매 제한 3년', () => {
  test('V-T32 ⑳ 끝나지 않았거나, 보낼 사본이 남았거나, 사건의 증거 묶음이 남은 제한은 남긴다', async () => {
    const keep = [
      await restriction({ status: 'ACTIVE', ends_at: new Date(NOW + DAY) }),
      await restriction({ ends_at: threeYearsAgo(1) }),
      await restriction({ status: 'ACTIVE', ends_at: threeYearsAgo(1) }),
      await restriction({ ends_at: new Date(NOW), ended_at: threeYearsAgo(1) }),
    ];
    const held = await fraudCase();
    await seedRow(admin, 'evidence_bundle', { case_id: held.id, status: 'SEALED' });
    keep.push(await restriction({ fraud_case_id: held.id }));
    const sending = await restriction();
    await seedRow(admin, 'booking_restriction_dispatch', { target: 'QUEUE', restriction_id: sending, restriction_state: 'LIFTED', state: 'FAILED' });
    keep.push(sending);
    await run('booking-restriction-retention');
    expect(await ids('booking_restriction')).toEqual(keep.sort());
    expect(await recorded('booking-restriction')).toEqual([]);
  });

  test('V-T32 ㉝-4 탈퇴한 계정의 제한은 끝난 날이 아니라 탈퇴한 날부터 3년 뒤 지우고, 처음 적은 탈퇴 시각을 지킨다', async () => {
    const [left, stays] = [randomUUID(), randomUUID()];
    const gone = await restriction({ account_id: left, ends_at: threeYearsAgo(30) });
    const kept = await restriction({ account_id: stays, ends_at: threeYearsAgo(30) });
    const marker = new FraudRetention(app, clock);
    await marker.markWithdrawn(left, threeYearsAgo());
    await marker.markWithdrawn(left, new Date(NOW));
    await marker.markWithdrawn(stays, threeYearsAgo(1));
    await run('booking-restriction-retention');
    expect(await ids('booking_restriction')).toEqual([kept]);
    expect(await recorded('booking-restriction')).toEqual([gone]);
  });

  test('V-T32 ⑳ 만료는 끝난 날, 일찍 푼 제한은 푼 날부터 3년이 지난 당일에 지우고, 남은 제한이 없는 계정만 보낼 사본도 지운다', async () => {
    const [gone, stays] = [randomUUID(), randomUUID()];
    const expired = await restriction({ account_id: gone, status: 'ACTIVE', version: 1 });
    const lifted = await restriction({ account_id: gone, ends_at: new Date(NOW + DAY), ended_at: threeYearsAgo(), version: 2 });
    const old = await restriction({ account_id: stays, version: 5 });
    const recent = await restriction({ account_id: stays, ends_at: new Date(NOW - DAY), version: 4 });
    for (const [account_id, restriction_id, version] of [[gone, lifted, 2], [stays, old, 5]] as const) for (const target of ['QUEUE', 'PURCHASE']) await seedRow(admin, 'booking_restriction_dispatch', { account_id, target, restriction_id, version, state: 'APPLIED' });
    await run('booking-restriction-retention');
    expect(await ids('booking_restriction')).toEqual([recent]);
    expect(await ids('booking_restriction_dispatch', 'account_id')).toEqual([stays]);
    expect(await recorded('booking-restriction')).toEqual([expired, lifted, old].sort());

    // 가장 큰 판의 행이 먼저 지워져도 새 제한의 판은 뒤로 가지 않는다(받는 쪽은 작은 판을 버린다)
    const next = await new DrizzleFraudRestrictions(admin).restrict({ accountId: stays, caseId: randomUUID(), restrictionId: randomUUID(), version: 1, untilMs: NOW + DAY, actedBy: randomUUID() });
    expect(next.version).toBe(6);
  });

  test('V-T32 ⑳ 제한을 풀면 푼 때를 적고, 다시 걸면 비운다', async () => {
    const rows = new DrizzleFraudRestrictions(app);
    const i = { accountId: randomUUID(), caseId: randomUUID(), restrictionId: randomUUID(), version: 1, untilMs: NOW + 100 * DAY, actedBy: randomUUID() };
    const ended = async () => (await admin.pool.query<{ ended_at: Date | null }>('select ended_at from booking_restriction where id = $1', [i.restrictionId])).rows[0]!.ended_at;
    await rows.restrict(i);
    expect(await ended()).toBeNull();
    await rows.lift({ ...i, nowMs: NOW });
    expect(await ended()).toEqual(new Date(NOW));
    await rows.restrict(i);
    expect(await ended()).toBeNull();
    await rows.liftRestriction({ restrictionId: i.restrictionId, approvalId: randomUUID(), nowMs: NOW + 1 });
    expect(await ended()).toEqual(new Date(NOW + 1));
  });
});

describe('회차 기록 공연일 + 30일', () => {
  const event = async (o: { withCase?: boolean } = {}) => {
    const eventId = randomUUID();
    const loose = randomUUID();
    await seedRow(admin, 'fraud_cluster', { id: loose, event_id: eventId });
    await seedRow(admin, 'fraud_cluster_member', { cluster_id: loose });
    await seedRow(admin, 'fraud_cluster_run', { event_id: eventId, generation: 1, attempt: 1 });
    await seedRow(admin, 'fraud_snapshot', { event_id: eventId, version: 1 });
    const c = o.withCase ? await fraudCase({ eventId }) : undefined;
    return { eventId, loose, linked: c?.clusterId };
  };
  test('V-T32 ㉑ 기한이 남았거나 일정을 모르는 회차는 남기고, 하나라도 모르면 성공으로 적지 않는다', async () => {
    const waiting = await event();
    const unknown = await event();
    const { j, at, lastSuccess } = job({ [waiting.eventId]: NOW - KEEP_MS + 60_000 });
    at.advance(1_000);
    expect(await j.runOnce()).toEqual({ purged: 0, kept: 1, unknown: 1 });
    expect(await lastSuccess()).toBe(Math.floor(NOW / 1000));
    for (const t of ['fraud_snapshot', 'fraud_cluster_run', 'fraud_cluster']) expect(await ids(t, 'event_id'), t).toEqual([waiting.eventId, unknown.eventId].sort());
  });

  test('V-T32 ㉑ 기한이 지나면 사건이 없는 회차는 모두, 사건이 있는 회차는 사건에 이어지지 않은 묶음만 지운다', async () => {
    const plain = await event();
    const cased = await event({ withCase: true });
    const ends = NOW - KEEP_MS;
    const { j, at, lastSuccess } = job({ [plain.eventId]: ends, [cased.eventId]: ends });
    at.advance(1_000);
    expect(await j.runOnce()).toEqual({ purged: 2, kept: 0, unknown: 0 });
    expect(await lastSuccess()).toBe(Math.floor((NOW + 1_000) / 1000));
    expect(await ids('fraud_cluster')).toEqual([cased.linked]);
    expect(await ids('fraud_cluster_member', 'cluster_id')).toEqual([cased.linked]);
    for (const t of ['fraud_snapshot', 'fraud_cluster_run']) expect(await ids(t, 'event_id'), t).toEqual([cased.eventId]);
    expect((await ids('fraud_case')).length).toBe(1);
    expect(await recorded('fraud-event-record')).toEqual([plain.eventId, cased.eventId].sort());
    expect(await j.runOnce()).toEqual({ purged: 0, kept: 0, unknown: 0 });
    // 사건이 3년 뒤 지워지면 그 회차의 고정 기록도 다음 바퀴에 지워진다
    await run('fraud-case-retention');
    expect(await j.runOnce()).toEqual({ purged: 1, kept: 0, unknown: 0 });
    expect(await ids('fraud_snapshot', 'event_id')).toEqual([]);
  });
});

test('[ASVS v5.0.0-13.2.2] ST-T24 ⑲ 조사 저장소 파기 작업의 로그인 역할은 파기 기록 넣기만 되고, 같은 회차를 다시 적어도 한 줄이다', async () => {
  await admin.pool.query("create role it_inv_purge login password 'it' in role ops_purge_writer_login");
  const db = createDatabase({ url: pg.urlFor('it_inv_purge', 'it'), applicationName: 'it-inv-purge', max: 1 });
  try {
    const due = { eventId: randomUUID(), retainUntil: new Date(NOW - 1).toISOString(), counts: {} };
    await recordPartition(db, due, STORED_TABLES, NOW);
    await recordPartition(db, due, STORED_TABLES, NOW + DAY);
    const { rows } = await admin.pool.query('select service, target, basis, ref_kind, refs, ref_count, tables, erased_at from erasure_record');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ service: 'inv-ingest', target: 'inv-partition', basis: 'RETENTION_EXPIRED', ref_kind: 'PARTITION', refs: [due.eventId], ref_count: 1, erased_at: new Date(NOW) });
    expect(rows[0].tables.map((t: { table: string }) => t.table)).toEqual(['inv.inv_request', 'inv.inv_step', 'inv.inv_behavior', 'inv.inv_link', 'inv.inv_request_reduced']);
    for (const text of ['select refs from erasure_record', 'select 1 from fraud_case', 'delete from erasure_record']) await expect(db.pool.query(text), text).rejects.toMatchObject({ code: '42501' });
  } finally {
    await db.close();
  }
});
