// 기관에 낸 제출 파일의 보존 끝 파기(ops 0107·0108, ADR-0579, FR-034)를 실제 PostgreSQL 18에서 본다.
// 파기는 운영과 같은 로그인 역할(ops_audit_purge_login 멤버)로 붙어 돈다. 저장소에서 앞 판까지 지우는 것은 compliance-documents-s3 시험이 본다.
import { randomUUID } from 'node:crypto';
import { createDatabase, DATA_ERASED_TOPIC, type Database, systemClock } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { anyRef, erasureFunctionAttempts, erasureFunctionRow, EXPECTED_ERASURE_ATTEMPTS } from '../../../packages/platform/test-int/erasure-function.js';
import { seedRow } from '../../../packages/platform/test-int/seed-row.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzleAuditChain } from '../src/modules/audit/index.js';
import { DrizzleComplianceRecords, MemoryComplianceDocumentBlobs, PROVISION_LEDGER_PURGE_RECORD_TYPE, retainUntilOf, AGENCY_ORIGINAL_PURGE_RECORD_TYPE, AGENCY_ORIGINALS, REQUEST_SUBJECT_PURGE_RECORD_TYPE, RequestFilePurger, RequestSubjectPurger, SUBMISSION_FILE_PURGE_RECORD_TYPE, SUBMISSION_FILES, DrizzleLegalRecordTargets, ProvisionLedgerPurger, RETENTION_HOLD_PURGE_RECORD_TYPE, RetentionHoldPurger } from '../src/modules/compliance/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const SUBMITTED = Date.parse('2026-12-25T01:00:00.000Z');
const NAME = '홍길동-제출자료.csv';

let container: PostgresContainer | undefined;
let superDb: Database;
let purgeDb: Database;
let admin: pg.Client;
let app: pg.Client;
let blobs: MemoryComplianceDocumentBlobs;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  await admin.query("CREATE ROLE it_purge LOGIN PASSWORD 'it-purge' IN ROLE ops_audit_purge_login");
  await admin.query("CREATE ROLE it_app LOGIN PASSWORD 'it-app' IN ROLE ops_app");
  superDb = createDatabase({ url: container.url, applicationName: 'ops-svc-file-purge-it' });
  purgeDb = createDatabase({ url: container.urlFor('it_purge', 'it-purge'), applicationName: 'ops-svc-file-purge-it-job' });
  app = new pg.Client({ connectionString: container.urlFor('it_app', 'it-app') });
  await app.connect();
});
afterAll(async () => {
  await app?.end().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  await purgeDb?.close().catch(() => undefined);
  await superDb?.close().catch(() => undefined);
  container?.stop();
});
beforeEach(async () => {
  for (const t of ['retention_hold', 'takedown_notice', 'provision_ledger', 'compliance_document', 'data_request', 'admin_data_access_purge_run', 'outbox']) await admin.query(`delete from ${t}`);
  blobs = new MemoryComplianceDocumentBlobs();
});

type Kind = 'CDR' | 'SUBSCRIBER' | 'REPORT';
/** 보전 표시 하나(원장이 원본이다) */
const hold = (kind: 'DATA_REQUEST' | 'NOTICE', targetId: string, status = 'ACTIVE') =>
  seedRow(superDb, 'retention_hold', { id: randomUUID(), target_kind: kind, target_id: targetId, reason: 'DISPUTE', document_ref: '2026가합1', note: '소송', status, release_requested_by: randomUUID(), release_confirmed_by: randomUUID() });
const release = () => app.query("update retention_hold set status = 'RELEASED', ended_at = now(), release_requested_by = gen_random_uuid(), release_confirmed_by = gen_random_uuid()");
/** 게시물 통보 하나와 그 파일 */
async function notice(status: 'OPEN' | 'TAKEN_DOWN' | 'WITHDRAWN', fileKind = 'OFFICIAL_LETTER'): Promise<{ id: string; noticeId: string; key: string }> {
  const [noticeId, id] = [randomUUID(), randomUUID()];
  const key = `compliance/notices/${noticeId}/${id}`;
  await seedRow(superDb, 'takedown_notice', { id: noticeId, status, requester: 'AGENCY', deadline: 'H24', review_ids: '[]', withdrawn_at: status === 'WITHDRAWN' ? new Date(SUBMITTED) : null });
  await seedRow(superDb, 'compliance_document', { id, owner_kind: 'NOTICE', owner_id: noticeId, kind: fileKind, media_type: 'application/pdf', size_bytes: 3, original_name: NAME, object_key: key });
  await blobs.put(key, Buffer.from('pdf'));
  return { id, noticeId, key };
}
/** 요청 하나와 그 파일. 제출했으면 대장도 있다 */
async function file(kind: Kind, o: { submitted?: boolean; fileKind?: string; status?: string; hold?: boolean } = {}): Promise<{ id: string; requestId: string; key: string }> {
  const requestId = randomUUID();
  const id = randomUUID();
  const key = `compliance/data-requests/${requestId}/${id}`;
  const retain = retainUntilOf(kind, SUBMITTED);
  const retainAt = retain === undefined ? null : new Date(retain);
  await seedRow(superDb, 'data_request', { id: requestId, kind, requester: 'POLICE', subjects: '[{"kind":"PHONE","value":"+821012345678"}]', data_items: '["BOOKINGS"]', retain_until: retainAt, version: 1, status: o.status ?? 'SUBMITTED', submitted_at: (o.status ?? 'SUBMITTED') === 'SUBMITTED' ? new Date(SUBMITTED) : null, updated_at: new Date(SUBMITTED) });
  if (o.hold) await hold('DATA_REQUEST', requestId);
  await seedRow(superDb, 'compliance_document', { id, owner_kind: 'DATA_REQUEST', owner_id: requestId, kind: o.fileKind ?? 'SUBMISSION_FILE', media_type: 'text/csv', size_bytes: 3, original_name: NAME, object_key: key });
  if (o.submitted !== false) await seedRow(superDb, 'provision_ledger', { request_id: requestId, submitted_at: new Date(SUBMITTED), file_sha256: Buffer.alloc(32, 7), retain_until: retainAt });
  await blobs.put(key, Buffer.from('a,b'));
  return { id, requestId, key };
}
const left = async () => (await admin.query('select id::text as id from compliance_document')).rows.map((r: { id: string }) => r.id).sort();
const purger = (files: { dispose(key: string): Promise<void> } = blobs, o: ConstructorParameters<typeof RequestFilePurger>[3] = {}) => new RequestFilePurger(purgeDb, files, SUBMISSION_FILES, { setRole: true, ...o });
const run = (nowMs: number, dryRun = false, p = purger()) => p.run({ nowMs, runId: randomUUID(), batchId: randomUUID(), dryRun });
const chained = async (id: string, type: string = SUBMISSION_FILE_PURGE_RECORD_TYPE) => (await new DrizzleAuditChain(superDb).entriesBetween(1, 1_000_000)).filter((e) => e.record?.recordType === type && e.record.recordId === id);
const ONE_YEAR = retainUntilOf('SUBSCRIBER', SUBMITTED)!;
const THREE_YEARS = Date.parse('2029-12-25T01:00:00.000Z');
const SEVEN_YEARS = retainUntilOf('CDR', SUBMITTED)!;

const originals = (files: { dispose(key: string): Promise<void> } = blobs) => new RequestFilePurger(purgeDb, files, AGENCY_ORIGINALS, { setRole: true });
const subjects = () => new RequestSubjectPurger(purgeDb, { setRole: true });
const runSubjects = (nowMs: number, dryRun = false) => subjects().run({ nowMs, runId: randomUUID(), batchId: randomUUID(), dryRun });
const named = async () => (await admin.query("select id::text as id from data_request where subjects <> '[]'::jsonb")).rows.map((r: { id: string }) => r.id).sort();

describe('기관이 보낸 원본과 대상자 값의 보존 끝 파기(PostgreSQL, D25-14)', () => {
  test('ORIGINAL ① [ASVS v5.0.0-14.2.7] 요청서와 허가서 원본은 대장의 기한이 지난 뒤 파일과 함께 지우고, 제출 파일은 건드리지 않는다. 신고기관 공문 요청의 원본은 처리한 지 3년에 지운다', async () => {
    const letter = await file('SUBSCRIBER', { fileKind: 'OFFICIAL_LETTER' });
    const warrant = await file('CDR', { fileKind: 'COURT_WARRANT' });
    const sent = await file('SUBSCRIBER');
    const report = await file('REPORT', { fileKind: 'OFFICIAL_LETTER' });
    expect(await run(ONE_YEAR, false, originals())).toEqual({ candidates: 0, purged: 0 });
    expect(await run(ONE_YEAR + 1, true, originals())).toEqual({ candidates: 1, purged: 0 });
    expect(await run(ONE_YEAR + 1, false, originals())).toEqual({ candidates: 1, purged: 1 });
    expect(blobs.objects.has(letter.key)).toBe(false);
    expect(await run(THREE_YEARS, false, originals())).toEqual({ candidates: 0, purged: 0 });
    expect(await run(THREE_YEARS + 1, false, originals())).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual([sent.id, warrant.id].sort());
    expect(await chained(report.id, AGENCY_ORIGINAL_PURGE_RECORD_TYPE)).toHaveLength(1);
    expect(await run(SEVEN_YEARS + 1, false, originals())).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual([sent.id]);
    expect([...blobs.objects.keys()]).toEqual([sent.key]);
    expect(await chained(letter.id, AGENCY_ORIGINAL_PURGE_RECORD_TYPE)).toHaveLength(1);
    expect(await chained(warrant.id, AGENCY_ORIGINAL_PURGE_RECORD_TYPE)).toHaveLength(1);
    const { rows } = await admin.query<{ body: string }>("select convert_from(payload, 'UTF8') as body from outbox where topic = $1 order by seq", [DATA_ERASED_TOPIC]);
    expect(rows.map((r) => JSON.parse(r.body))).toEqual([letter, report, warrant].map((f) => expect.objectContaining({ target: 'agency-original', refs: [f.id] })));
  });

  test('ORIGINAL ② [ASVS v5.0.0-14.2.7] 거부한 요청은 요청의 기한을 따르고, 처리 중이거나 보전 표시가 있으면 원본과 제출 파일을 남긴다. 거는 중과 푸는 중도 걸린 것이다', async () => {
    const refused = await file('SUBSCRIBER', { fileKind: 'OFFICIAL_LETTER', submitted: false, status: 'REFUSED' });
    const kept = [await file('SUBSCRIBER', { fileKind: 'OFFICIAL_LETTER', submitted: false, status: 'RECEIVED' }), await file('SUBSCRIBER', { fileKind: 'OFFICIAL_LETTER', hold: true })];
    for (const status of ['SETTING', 'RELEASE_REQUESTED', 'RELEASING']) {
      const f = await file('SUBSCRIBER', { fileKind: 'OFFICIAL_LETTER' });
      await hold('DATA_REQUEST', f.requestId, status);
      kept.push(f);
    }
    expect(await run(SEVEN_YEARS + 1, false, originals())).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual(kept.map((f) => f.id).sort());
    expect(blobs.objects.has(refused.key)).toBe(false);
    const heldFile = await file('SUBSCRIBER', { hold: true });
    await run(SEVEN_YEARS + 1);
    expect(await left()).toContain(heldFile.id);
  });

  test('ORIGINAL ③ [ASVS v5.0.0-14.2.7] 게시물 통보의 공문은 가린 조치를 철회한 지 3년에 지우고, 조치가 아직 효력이 있거나 처리 전이거나 보전 표시가 있으면 남긴다', async () => {
    const withdrawn = await notice('WITHDRAWN');
    const held = await notice('WITHDRAWN');
    await hold('NOTICE', held.noticeId);
    // 대상 종류가 다른 표시는 이 통보를 남기지 않는다
    await hold('DATA_REQUEST', withdrawn.noticeId);
    const kept = [held, await notice('TAKEN_DOWN'), await notice('OPEN')];
    expect(await run(THREE_YEARS, false, originals())).toEqual({ candidates: 0, purged: 0 });
    expect(await run(SEVEN_YEARS + 1, false, originals())).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual(kept.map((f) => f.id).sort());
    expect(blobs.objects.has(withdrawn.key)).toBe(false);
    expect((await chained(withdrawn.id, AGENCY_ORIGINAL_PURGE_RECORD_TYPE))[0]!.record!.payload).toMatchObject({ noticeId: withdrawn.noticeId });
  });

  test('ORIGINAL ④ 지우는 정비와 표시 걸기가 겹치면 한쪽을 기다린다: 먼저 건 표시는 지켜지고, 먼저 지운 것은 이미 지웠다고 답한다', async () => {
    const targets = new DrizzleLegalRecordTargets(superDb, () => ONE_YEAR + 1);
    const one = await file('SUBSCRIBER', { fileKind: 'OFFICIAL_LETTER' });
    // 거는 쪽이 잠금을 쥔 채 표시를 적는다
    await admin.query('begin');
    await admin.query("select pg_advisory_xact_lock(hashtext('legal-record-hold'))");
    const purging = run(ONE_YEAR + 1, false, originals());
    await expect.poll(async () => (await app.query("select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted")).rows[0].n, { timeout: 15_000 }).toBe(1);
    await hold('DATA_REQUEST', one.requestId);
    await admin.query('commit');
    expect((await purging).purged).toBe(0);
    expect(await targets.set('DATA_REQUEST', one.requestId, 'DISPUTE')).toBe('PRESENT');
    await release();
    // 원본·대상자·대장이 다 지워져야 지운 요청이다
    await run(ONE_YEAR + 1, false, originals());
    expect((await targets.find('DATA_REQUEST', one.requestId)).state).toBe('PRESENT');
    await runSubjects(ONE_YEAR + 1);
    await new ProvisionLedgerPurger(purgeDb, { setRole: true }).run({ nowMs: ONE_YEAR + 1, runId: randomUUID(), batchId: randomUUID(), dryRun: false });
    expect(await targets.set('DATA_REQUEST', one.requestId, 'DISPUTE')).toBe('ERASED');
    expect(await targets.find('DATA_REQUEST', randomUUID())).toEqual({ state: 'NOT_FOUND', targetId: null });
    const n = await notice('WITHDRAWN');
    expect((await targets.find('NOTICE', n.noticeId)).state).toBe('PRESENT');
    await run(THREE_YEARS + 1, false, originals());
    expect((await new DrizzleLegalRecordTargets(superDb, () => THREE_YEARS + 1).find('NOTICE', n.noticeId)).state).toBe('ERASED');
  });

  test('SUBJECT ① [ASVS v5.0.0-14.2.7] 끝난 요청의 대상자 값만 기한 뒤 비우고 요청 행은 남긴다. 처리 중이거나 보전 표시가 있으면 그대로이고, 신고기관 공문 요청은 3년이다', async () => {
    const done = await file('SUBSCRIBER');
    const refused = await file('SUBSCRIBER', { submitted: false, status: 'REFUSED' });
    const kept = [
      await file('SUBSCRIBER', { submitted: false, status: 'APPROVED' }),
      await file('SUBSCRIBER', { hold: true }),
      await file('REPORT'),
      await file('CDR'),
    ].map((f) => f.requestId);
    expect(await runSubjects(ONE_YEAR)).toEqual({ candidates: 0, purged: 0 });
    expect(await runSubjects(ONE_YEAR + 1, true)).toEqual({ candidates: 2, purged: 0 });
    expect(await runSubjects(ONE_YEAR + 1)).toEqual({ candidates: 2, purged: 2 });
    expect(await runSubjects(ONE_YEAR + 1)).toEqual({ candidates: 0, purged: 0 });
    expect(await named()).toEqual([...kept].sort());
    expect((await admin.query('select count(*)::int as n from data_request')).rows[0].n).toBe(6);
    const [entry] = await chained(done.requestId, REQUEST_SUBJECT_PURGE_RECORD_TYPE);
    const report = kept[2]!;
    expect(JSON.stringify(entry)).not.toContain('821012345678');
    const { rows } = await admin.query<{ body: string }>("select convert_from(payload, 'UTF8') as body from outbox where topic = $1", [DATA_ERASED_TOPIC]);
    expect(rows.map((r) => JSON.parse(r.body))).toEqual([expect.objectContaining({ target: 'request-subject', refs: [done.requestId, refused.requestId].sort(), tables: [{ table: 'data_request', method: 'CLEAR' }] })]);
    expect(await runSubjects(THREE_YEARS + 1)).toEqual({ candidates: 1, purged: 1 });
    expect(await named()).not.toContain(report);
  });

  test('LEDGER-REPORT ① [ASVS v5.0.0-14.2.7] 신고기관에 낸 기록의 제공 대장은 제출한 지 3년이 지나면 지우고, 보전 표시가 있으면 남긴다. 다른 종류의 기한은 그대로다(D25-29)', async () => {
    const report = await file('REPORT');
    const held = await file('REPORT', { hold: true });
    const cdr = await file('CDR');
    const ledgers = new ProvisionLedgerPurger(purgeDb, { setRole: true });
    const purge = (nowMs: number) => ledgers.run({ nowMs, runId: randomUUID(), batchId: randomUUID(), dryRun: false });
    const kept = async () => (await admin.query('select request_id::text as id from provision_ledger')).rows.map((r: { id: string }) => r.id).sort();
    const idOf = async (requestId: string) => (await admin.query('select id::text as id from provision_ledger where request_id = $1', [requestId])).rows[0].id as string;
    const reportLedger = await idOf(report.requestId);

    expect(await purge(THREE_YEARS)).toEqual({ candidates: 0, purged: 0 });
    // 파일과 대상자 값을 먼저 지워도 대장이 남아 있으면 표시를 걸 수 있다
    const targets = new DrizzleLegalRecordTargets(superDb, () => THREE_YEARS + 1);
    await run(THREE_YEARS + 1);
    await runSubjects(THREE_YEARS + 1);
    expect((await targets.find('DATA_REQUEST', report.requestId)).state).toBe('PRESENT');
    expect(await purge(THREE_YEARS + 1)).toEqual({ candidates: 1, purged: 1 });
    expect(await kept()).toEqual([held.requestId, cdr.requestId].sort());
    expect((await targets.find('DATA_REQUEST', report.requestId)).state).toBe('ERASED');

    const [entry] = await chained(reportLedger, PROVISION_LEDGER_PURGE_RECORD_TYPE);
    expect(entry!.record!.payload).toMatchObject({ requestId: report.requestId, retainUntil: new Date(THREE_YEARS).toISOString() });
    expect(await new DrizzleAuditChain(superDb).sourceMatches(entry!)).toBe(true);
    const { rows } = await admin.query<{ body: string }>("select convert_from(payload, 'UTF8') as body from outbox where topic = $1", [DATA_ERASED_TOPIC]);
    expect(rows.map((r) => JSON.parse(r.body)).filter((e) => e.target === 'provision-ledger')).toEqual([expect.objectContaining({ basis: 'RETENTION_EXPIRED', refs: [reportLedger] })]);

    // 대장이 없어도 처리한 요청은 그대로 읽힌다
    const records = new DrizzleComplianceRecords(superDb);
    expect(await records.findProvisionLedger(report.requestId)).toBeUndefined();
    expect((await records.findDataRequest(report.requestId))?.status).toBe('SUBMITTED');
  });

  test('SUBJECT ② [ASVS v5.0.0-8.2.1] 지운 때가 없는 빈 목록은 DB가 받지 않고, 파기 역할은 보류를 풀거나 다른 칸을 고치지 못한다', async () => {
    const one = await file('SUBSCRIBER');
    await expect(app.query("update data_request set subjects = '[]'::jsonb where id = $1", [one.requestId])).rejects.toMatchObject({ code: '23514' });
    await expect(app.query('update data_request set subjects_erased_at = now() where id = $1', [one.requestId])).rejects.toMatchObject({ code: '23514' });
    expect((await admin.query("select convalidated from pg_constraint where conname = 'data_request_subjects_check'")).rows).toEqual([{ convalidated: true }]);
    const job = new pg.Client({ connectionString: container!.urlFor('it_purge', 'it-purge') });
    await job.connect();
    try {
      await job.query('set role ops_audit_purge');
      for (const text of ["update retention_hold set status = 'RELEASED'", 'select note from retention_hold', "update data_request set status = 'REFUSED'", 'delete from data_request']) await expect(job.query(text), text).rejects.toMatchObject({ code: '42501' });
    } finally {
      await job.end();
    }
  });
});

describe('끝난 보전 표시의 파기(PostgreSQL, D25-20)', () => {
  test('HOLD ① [ASVS v5.0.0-14.2.7] 풀렸거나 걸지 못한 지 3년이 지난 표시만 지우고, 걸려 있는 표시와 감사 기록은 남긴다', async () => {
    const at = (status: string, endedAt: number | null) => admin.query<{ id: string }>("insert into retention_hold (id, target_kind, target_id, reason, document_ref, note, status, created_by, created_at, release_requested_by, release_confirmed_by, ended_at, updated_at, version, idempotency_key, request_hash) values (gen_random_uuid(), 'ORDER', gen_random_uuid(), 'DISPUTE', '비밀문서', 'b', $1, gen_random_uuid(), now(), gen_random_uuid(), gen_random_uuid(), $2, now(), 1, gen_random_uuid(), 'h') returning id::text as id", [status, endedAt === null ? null : new Date(endedAt)]).then((r) => r.rows[0]!.id);
    const gone = [await at('RELEASED', SUBMITTED), await at('REJECTED', SUBMITTED)].sort();
    const kept = [await at('RELEASED', SUBMITTED + 1), await at('ACTIVE', null), await at('RELEASING', null), await at('SETTING', null)].sort();
    const purge = (nowMs: number) => new RetentionHoldPurger(purgeDb, { setRole: true }).run({ nowMs, runId: randomUUID(), batchId: randomUUID(), dryRun: false });
    expect(await purge(THREE_YEARS)).toEqual({ candidates: 0, purged: 0 });
    expect(await purge(THREE_YEARS + 1)).toEqual({ candidates: 2, purged: 2 });
    expect((await admin.query('select id::text as id from retention_hold order by 1')).rows.map((r: { id: string }) => r.id)).toEqual(kept);
    const [entry] = await chained(gone[0]!, RETENTION_HOLD_PURGE_RECORD_TYPE);
    expect(JSON.stringify(entry)).not.toContain('비밀문서');
    const { rows } = await admin.query<{ body: string }>("select convert_from(payload, 'UTF8') as body from outbox where topic = $1", [DATA_ERASED_TOPIC]);
    expect(rows.map((r) => JSON.parse(r.body))).toEqual([expect.objectContaining({ target: 'retention-hold', refs: gone })]);
  });

  test('HOLD ② [ASVS v5.0.0-2.3.1] 법정 기록에 따로 두던 보류 칸은 적지 못한다. 보전 표시는 원장 하나뿐이다', async () => {
    const one = await file('SUBSCRIBER');
    for (const [table, key] of [['data_request', 'id'], ['provision_ledger', 'request_id'], ['compliance_document', 'owner_id']]) await expect(app.query(`update ${table} set delete_hold_ref = gen_random_uuid() where ${key} = $1`, [one.requestId]), table).rejects.toMatchObject({ code: '23514' });
    expect((await admin.query("select count(*)::int as n from pg_constraint where conname like '%_delete_hold_unused_check' and convalidated")).rows[0].n).toBe(3);
  });
});

describe('제출 파일 보존 끝 파기(PostgreSQL)', () => {
  test('FILE ① [ASVS v5.0.0-14.2.7] 통신이용자정보는 1년, 통신사실확인자료는 7년이 지난 뒤에만 행과 저장소의 파일을 함께 지우고, 요청서 원본은 남긴다. 신고기관에 낸 파일은 낸 지 3년에 지운다', async () => {
    const subscriber = await file('SUBSCRIBER');
    const cdr = await file('CDR');
    const report = await file('REPORT');
    const letter = await file('SUBSCRIBER', { fileKind: 'OFFICIAL_LETTER' });
    expect(await run(ONE_YEAR)).toEqual({ candidates: 0, purged: 0 });
    expect(await run(ONE_YEAR + 1, true)).toEqual({ candidates: 1, purged: 0 });
    expect(blobs.objects.size).toBe(4);
    expect(await run(ONE_YEAR + 1)).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual([cdr.id, report.id, letter.id].sort());
    expect([...blobs.objects.keys()].sort()).toEqual([cdr.key, report.key, letter.key].sort());
    expect(await run(THREE_YEARS)).toEqual({ candidates: 0, purged: 0 });
    expect(await run(THREE_YEARS + 1)).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual([cdr.id, letter.id].sort());
    expect(blobs.objects.has(report.key)).toBe(false);
    expect(await run(SEVEN_YEARS + 1)).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual([letter.id]);

    const [entry] = await chained(subscriber.id);
    expect(Object.keys(entry!.record!.payload).sort()).toEqual(['fileSha256', 'purgeBatchId', 'purgedAt', 'requestId', 'retainUntil']);
    expect(JSON.stringify(entry)).not.toContain('홍길동');
    const { rows } = await admin.query<{ body: string }>("select convert_from(payload, 'UTF8') as body from outbox where topic = $1 order by seq", [DATA_ERASED_TOPIC]);
    expect(rows.map((r) => JSON.parse(r.body))).toEqual([subscriber, report, cdr].map((f) => expect.objectContaining({ service: 'ops-svc', target: 'submission-file', basis: 'RETENTION_EXPIRED', refs: [f.id] })));
  });

  test('FILE ② [ASVS v5.0.0-14.2.7] 보전 표시가 있으면 기한이 지나도 남기고, 제출하지 않은 파일은 요청의 기한으로 지운다', async () => {
    const byLedger = await file('SUBSCRIBER', { hold: true });
    const byFile = await file('SUBSCRIBER', { submitted: false, hold: true });
    const unsent = await file('SUBSCRIBER', { submitted: false });
    expect(await run(SEVEN_YEARS + 1)).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual([byLedger.id, byFile.id].sort());
    expect(blobs.objects.has(unsent.key)).toBe(false);
    await release();
    expect(await run(SEVEN_YEARS + 1)).toEqual({ candidates: 2, purged: 2 });
    expect(blobs.objects.size).toBe(0);
  });

  test('FILE ②-2 [ASVS v5.0.0-14.2.7] 게시물 조치 결과서는 조치를 철회한 지 3년에 지우고, 조치가 효력이 있거나 보전 표시가 있으면 남긴다. 신고기관 요청은 거부한 때부터 세고 처리 중이면 남긴다(D25-25)', async () => {
    const withdrawn = await notice('WITHDRAWN', 'TAKEDOWN_REPORT');
    const letter = await notice('WITHDRAWN');
    const heldNotice = await notice('WITHDRAWN', 'TAKEDOWN_REPORT');
    await hold('NOTICE', heldNotice.noticeId);
    const refused = await file('REPORT', { submitted: false, status: 'REFUSED' });
    const kept = [letter, heldNotice, await notice('TAKEN_DOWN', 'TAKEDOWN_REPORT'), await file('REPORT', { submitted: false, status: 'EXTRACTED' }), await file('REPORT', { hold: true })];
    expect(await run(THREE_YEARS)).toEqual({ candidates: 0, purged: 0 });
    // 공문 원본이 먼저 지워져도 결과서가 남아 있으면 지운 통보가 아니다
    await run(THREE_YEARS + 1, false, originals());
    const stateOf = async (id: string) => (await new DrizzleLegalRecordTargets(superDb, () => THREE_YEARS + 1).find('NOTICE', id)).state;
    expect([await stateOf(withdrawn.noticeId), await stateOf(letter.noticeId)]).toEqual(['PRESENT', 'ERASED']);
    expect(await run(SEVEN_YEARS + 1)).toEqual({ candidates: 2, purged: 2 });
    expect(await left()).toEqual(kept.slice(1).map((f) => f.id).sort());
    expect([withdrawn, refused].map((f) => blobs.objects.has(f.key))).toEqual([false, false]);
    expect(await stateOf(withdrawn.noticeId)).toBe('ERASED');
    expect((await chained(withdrawn.id))[0]!.record!.payload).toMatchObject({ noticeId: withdrawn.noticeId, retainUntil: new Date(THREE_YEARS).toISOString() });
    // 저장소가 멈추면 행도 되돌아온다
    await release();
    const down = purger({ dispose: async () => Promise.reject(new Error('s3 down')) });
    await expect(run(SEVEN_YEARS + 1, false, down)).rejects.toThrow('s3 down');
    expect(await left()).toContain(heldNotice.id);
    expect((await run(SEVEN_YEARS + 1)).purged).toBe(2);
  });

  test('FILE ③ 저장소에서 지우지 못하면 행·체인·파기 기록이 함께 되돌아오고 실패가 남으며, 다음 실행이 끝낸다. 이미 없는 파일도 성공이다', async () => {
    const one = await file('SUBSCRIBER');
    const down = purger({ dispose: async () => Promise.reject(new Error('s3 down')) });
    await expect(run(ONE_YEAR + 1, false, down)).rejects.toThrow('s3 down');
    expect(await left()).toEqual([one.id]);
    expect(await chained(one.id)).toEqual([]);
    expect((await admin.query('select count(*)::int as n from outbox')).rows[0].n).toBe(0);
    expect((await admin.query('select result, candidates, purged from admin_data_access_purge_run')).rows).toEqual([{ result: 'FAILURE', candidates: 1, purged: 0 }]);
    blobs.objects.clear();
    expect(await run(ONE_YEAR + 1)).toEqual({ candidates: 1, purged: 1 });
  });

  test('FILE ④ [ASVS v5.0.0-8.2.1] [ASVS v5.0.0-13.2.2] 파기 역할은 요청 대상자를 읽거나 보류를 풀지 못하고, ops_app은 문서를 지우지 못하며, 함수는 이 대상도 정해진 꼴만 받는다', async () => {
    await file('SUBSCRIBER');
    await expect(app.query('delete from compliance_document')).rejects.toMatchObject({ code: '42501' });
    const job = new pg.Client({ connectionString: container!.urlFor('it_purge', 'it-purge') });
    await job.connect();
    try {
      await job.query('set role ops_audit_purge');
      await expect(job.query('select subjects from data_request')).rejects.toMatchObject({ code: '42501' });
      await expect(job.query("update compliance_document set kind = 'COURT_WARRANT'")).rejects.toMatchObject({ code: '42501' });
    } finally {
      await job.end();
    }
    const c = await purgeDb.pool.connect();
    try {
      const at = { clock: systemClock, service: 'ops-svc', target: 'submission-file', ref: anyRef(), role: 'ops_audit_purge' };
      expect(await erasureFunctionAttempts(c, at)).toEqual(EXPECTED_ERASURE_ATTEMPTS);
      const { good, committed } = await erasureFunctionRow(c, admin, at);
      expect(committed).toEqual([{ topic: DATA_ERASED_TOPIC, key: 'ops-svc:submission-file', record: good }]);
    } finally {
      c.release();
    }
  });
});
