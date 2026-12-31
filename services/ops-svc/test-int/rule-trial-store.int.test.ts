// 규칙 돌려 보기 저장소와 정상 범위·출처 칸(ops 0146·0147, ADR-0700·0701, FX-T25~FX-T28). 실제 PostgreSQL 18에서 앱 역할로 돈다.
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { seedRow } from '../../../packages/platform/test-int/seed-row.js';
import { PgSnapshotLedger } from '../../inv-ingest/src/snapshot-ledger.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzleInvestigationStore, DrizzleRuleTrialStore, type FraudCaseRecord, type FraudClusterRecord, type RuleTrialRecord } from '../src/modules/investigations/index.js';
import { CaseAlreadyExistsError, InvalidListCursorError, type CaseAuditRecord } from '../src/modules/investigations/domain/ports.js';
import { RuleTrialInProgressError } from '../src/modules/investigations/domain/rule-trial-ports.js';
import { candidate, CURRENT_RULES, hex, NOW } from '../test/post-sale-support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let container: PostgresContainer;
let admin: Database;
let app: Database;
let purge: Database;
let trials: DrizzleRuleTrialStore;
let cases: DrizzleInvestigationStore;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  admin = createDatabase({ url: container.url, applicationName: 'it-trial-admin', max: 4 });
  await admin.pool.query("create role it_trial_app login password 'it' in role ops_app");
  await admin.pool.query("create role it_trial_purge login password 'it' in role ops_purge_writer_login");
  app = createDatabase({ url: container.urlFor('it_trial_app', 'it'), applicationName: 'it-trial-app', max: 6 });
  purge = createDatabase({ url: container.urlFor('it_trial_purge', 'it'), applicationName: 'it-trial-purge', max: 1 });
  trials = new DrizzleRuleTrialStore(app);
  cases = new DrizzleInvestigationStore(app);
}, 300_000);
afterAll(async () => {
  await Promise.allSettled([app?.close(), purge?.close(), admin?.close()]);
  container?.stop();
});
beforeEach(async () => {
  await admin.pool.query('truncate fraud_rule_trial, fraud_rule_trial_cluster, fraud_step_baseline, fraud_snapshot, fraud_cluster, fraud_cluster_member, fraud_case, fraud_case_event cascade');
});

const audit = (recordId: string): CaseAuditRecord => ({ recordType: 'FRAUD_RULE_TRIAL_STARTED', recordId, payload: {}, nowMs: NOW });
const trialOf = (o: Partial<RuleTrialRecord> = {}): RuleTrialRecord => ({
  trialId: randomUUID(),
  eventId: randomUUID(),
  snapshotVersion: 1,
  ruleVersion: 'fraud-rules-v1',
  baseThresholds: CURRENT_RULES,
  changes: { syncWindowMs: 300 },
  reason: '창을 넓혀 본다',
  status: 'RUNNING',
  failureReason: null,
  requestedBy: randomUUID(),
  requestedAtMs: NOW,
  finishedAtMs: null,
  counts: null,
  verdicts: { fraud: 0, normal: 0, unknown: 0 },
  ...o,
});
const created = async (o: Partial<RuleTrialRecord> = {}): Promise<RuleTrialRecord> => {
  const t = trialOf(o);
  await trials.create(t, { audit: audit(t.trialId), result: {} });
  return t;
};
const COUNTS = { baseClusterCount: 1, changedClusterCount: 1, addedCount: 1, droppedCount: 1, actionedCaseCount: 0, actionedCaseFound: 0, clearedCaseCount: 0, clearedCaseCaught: 0, unknownAddedCount: 1 };
const finished = async (o: Partial<RuleTrialRecord> = {}) => {
  const t = await created(o);
  const rows = (['ADDED', 'DROPPED'] as const).map((kind) => ({ ...candidate([randomUUID(), randomUUID()]), rowId: randomUUID(), kind, position: 0, existingCaseId: null }));
  await trials.finish(t.trialId, { counts: COUNTS, rows }, NOW + 1_000, audit(t.trialId));
  return { trial: t, rows };
};
const caseFrom = (cluster: FraudClusterRecord): FraudCaseRecord => ({
  caseId: randomUUID(),
  eventId: cluster.eventId,
  clusterId: cluster.clusterId,
  status: 'INVESTIGATING',
  reasonCategory: 'MACRO_BOT',
  assigneeId: randomUUID(),
  cancelDeadlineAtMs: NOW,
  appealDueAtMs: null,
  approvalId: null,
  investigatorOpinion: null,
  outcomeLabel: null,
  version: 1,
  createdAtMs: NOW,
  closedAtMs: null,
  members: cluster.members,
  events: [],
});
const clusterFrom = (eventId: string, trialId: string): FraudClusterRecord => ({
  clusterId: randomUUID(),
  eventId,
  generation: 1,
  scoreBand: 'HIGH',
  accountCount: 1,
  purchaseCount: 3,
  limitPerPerson: 4,
  sharedAttributes: [],
  signals: [],
  snapshotVersion: 1,
  createdAtMs: NOW,
  ruleTrialId: trialId,
  members: [{ accountId: randomUUID(), ticketCount: 3, signals: [], addedBy: 'SYSTEM', removedAtMs: null, appealResult: 'NOT_REQUESTED', appealDueAtMs: null, lockExpiresAtMs: null }],
});

describe('시험의 접수와 계산', () => {
  test('FX-T26 ⑥ 한 회차에 도는 시험은 하나뿐이라, 함께 접수해도 하나만 들어가고 진 쪽은 감사 기록도 남기지 않는다', async () => {
    const eventId = randomUUID();
    const wanted = Array.from({ length: 4 }, () => trialOf({ eventId }));
    const results = await Promise.allSettled(wanted.map((t) => trials.create(t, { audit: audit(t.trialId), result: {} })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results) if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(RuleTrialInProgressError);
    const { rows } = await admin.pool.query('select count(*)::int as n from audit_chain where record_id = any($1::uuid[])', [wanted.map((t) => t.trialId)]);
    expect(rows[0].n).toBe(1);
  });

  test('FX-T26 여러 파드가 함께 잡아도 계산은 전체에서 하나만 돌고, 먼저 접수한 것부터다', async () => {
    const later = await created({ requestedAtMs: NOW + 1 });
    const first = await created({ requestedAtMs: NOW });
    const claimed = await Promise.all(Array.from({ length: 5 }, () => trials.claim(NOW)));
    expect(claimed.filter(Boolean).map((t) => t!.trialId)).toEqual([first.trialId]);
    expect((await trials.claimedBefore(NOW - 1)).length).toBe(0);
    expect((await trials.claimedBefore(NOW)).map((t) => t.trialId)).toEqual([first.trialId]);
    await trials.fail(first.trialId, 'TIMEOUT', NOW, audit(first.trialId));
    expect((await trials.claim(NOW))?.trialId).toBe(later.trialId);
    // 이미 닫은 시험의 늦은 결과는 버린다
    await trials.finish(first.trialId, { counts: COUNTS, rows: [] }, NOW, audit(first.trialId));
    expect(await trials.get(first.trialId)).toMatchObject({ status: 'FAILED', failureReason: 'TIMEOUT', counts: null });
  });

  test('FX-T26 목록은 새것부터 이어지고, 다른 회차의 커서는 거절하며, 하루 횟수는 그 계정만 센다', async () => {
    const eventId = randomUUID();
    const requestedBy = randomUUID();
    const made: string[] = [];
    for (let n = 0; n < 3; n += 1) made.unshift((await finished({ eventId, requestedBy, requestedAtMs: NOW + n })).trial.trialId);
    const page = await trials.list({ eventId, limit: 2 });
    expect(page.items.map((t) => t.trialId)).toEqual(made.slice(0, 2));
    expect((await trials.list({ eventId, cursor: page.nextCursor!, limit: 2 })).items.map((t) => t.trialId)).toEqual(made.slice(2));
    const other = await finished();
    await expect(trials.list({ eventId, cursor: other.trial.trialId, limit: 2 })).rejects.toBeInstanceOf(InvalidListCursorError);
    expect(await trials.countSince(requestedBy, NOW + 1)).toBe(2);
  });
});

describe('걸린 목록', () => {
  test('FX-T28 ② 두 사람이 함께 골라도 수가 맞고, 다른 시험의 줄은 고칠 수 없다', async () => {
    const { trial, rows } = await finished();
    const pick = (rowId: string, verdict: 'FRAUD' | 'NORMAL', trialId = trial.trialId) => trials.setVerdict({ trialId, rowId, verdict, actorId: randomUUID(), nowMs: NOW, audit: audit(trialId) });
    await Promise.all([pick(rows[0]!.rowId, 'FRAUD'), pick(rows[1]!.rowId, 'NORMAL')]);
    expect((await trials.get(trial.trialId))!.verdicts).toEqual({ fraud: 1, normal: 1, unknown: 0 });
    await pick(rows[0]!.rowId, 'NORMAL');
    expect((await trials.get(trial.trialId))!.verdicts).toEqual({ fraud: 0, normal: 2, unknown: 0 });
    const other = await finished();
    expect(await pick(rows[0]!.rowId, 'FRAUD', other.trial.trialId)).toBeNull();
    expect((await trials.clusters(trial.trialId)).map((r) => [r.kind, r.verdict])).toEqual([['ADDED', 'NORMAL'], ['DROPPED', 'NORMAL']]);
  });

  test('FX-T28 ③ 한 줄에서 사건을 함께 만들어도 하나만 생기고 출처가 남으며, 정식 후보 목록과 저장을 막지 않는다', async () => {
    const { trial, rows } = await finished();
    const make = () => {
      const cluster = clusterFrom(trial.eventId, trial.trialId);
      const c = caseFrom(cluster);
      return cases.putCase(c, { fromTrial: { rowId: rows[0]!.rowId, cluster, ruleVersion: trial.ruleVersion } }).then(() => c.caseId);
    };
    const results = await Promise.allSettled([make(), make()]);
    const [won] = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const [lost] = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
    expect(lost).toBeInstanceOf(CaseAlreadyExistsError);
    expect((await cases.getCase(won!))?.ruleTrialId).toBe(trial.trialId);
    expect((await trials.getCluster(rows[0]!.rowId))?.createdCaseId).toBe(won);
    const count = async () => (await cases.listClusters({ eventId: trial.eventId, generation: 1, sort: 'SCORE_DESC', limit: 10 })).items.length;
    expect(await count()).toBe(0);
    const { ruleTrialId: _, ...formal } = clusterFrom(trial.eventId, trial.trialId);
    await cases.putClusters(trial.eventId, 1, [formal], 'fraud-rules-v1');
    expect(await count()).toBe(1);
  });
});

test('FX-T25 ② 정상 범위는 가장 늦은 판의 것을 단계 차례로 주고, 같은 판을 다시 써도 그대로다', async () => {
  const eventId = randomUUID();
  const at = (step: 'QUEUE_ENTER' | 'ADMIT', p1Ms: number | null) => ({ step, journeyCount: 200, p1Ms, p50Ms: p1Ms, p99Ms: p1Ms });
  await cases.putStepBaselines(eventId, 1, [at('ADMIT', 1)], NOW);
  await cases.putStepBaselines(eventId, 2, [at('ADMIT', 5), at('QUEUE_ENTER', null)], NOW);
  await cases.putStepBaselines(eventId, 2, [at('ADMIT', 9)], NOW);
  expect(await cases.stepBaselines(eventId)).toEqual([at('QUEUE_ENTER', null), at('ADMIT', 5)]);
  expect(await cases.stepBaselines(randomUUID())).toEqual([]);
});

test('[ASVS v5.0.0-13.2.2] FX-T27 ⑤⑥ 파기 작업의 역할은 줄인 해시와 불일치만 적고, 원래 해시와 다른 표는 건드리지 못한다', async () => {
  const eventId = randomUUID();
  await cases.putSnapshot({ eventId, version: 1, frozenAtMs: NOW - 5, invHash: hex('a'), prevHash: null, tableHashes: { inv_request: hex('1') }, rowCounts: { inv_request: 2 }, rangeFromMs: NOW - 9, late: true, verifyStatus: null, verifiedAtMs: null });
  const ledger = new PgSnapshotLedger(purge);
  const version = { version: 1, frozenAtMs: NOW - 5, rangeFromMs: NOW - 9, prevHash: null, late: true, invHash: hex('a'), reduced: false };
  expect(await ledger.versionsOf(eventId)).toEqual([version]);
  await ledger.markReduced(eventId, [{ version: 1, reducedHash: hex('b'), tableHashes: { inv_step: hex('2') }, rowCounts: { inv_step: 7 } }], NOW);
  expect(await ledger.versionsOf(eventId)).toEqual([{ ...version, reduced: true }]);
  expect(await cases.latestSnapshot(eventId)).toMatchObject({ invHash: hex('a'), reduced: { atMs: NOW, hash: hex('b'), tableHashes: { inv_step: hex('2') }, rowCounts: { inv_step: 7 } } });
  await ledger.markMismatch(eventId, 1, NOW);
  expect(await cases.isSnapshotExportBlocked(eventId, 1)).toBe(true);
  expect(await cases.frozenEvents()).toEqual([eventId]);

  await seedRow(admin, 'fraud_cluster', { event_id: eventId });
  for (const sql of ["update fraud_snapshot set inv_hash = '\\x00'", 'delete from fraud_snapshot', 'select * from fraud_cluster', 'select * from fraud_rule_trial_cluster']) {
    const client = await purge.pool.connect();
    try {
      await client.query('begin');
      await client.query('set local role ops_purge_writer');
      await expect(client.query(sql), sql).rejects.toMatchObject({ code: '42501' });
    } finally {
      await client.query('rollback');
      client.release();
    }
  }
});
