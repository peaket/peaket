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
import { MemoryComplianceDocumentBlobs, retainUntilOf, AGENCY_ORIGINAL_PURGE_RECORD_TYPE, AGENCY_ORIGINALS, REQUEST_SUBJECT_PURGE_RECORD_TYPE, RequestFilePurger, RequestSubjectPurger, SUBMISSION_FILE_PURGE_RECORD_TYPE, SUBMISSION_FILES } from '../src/modules/compliance/index.js';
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
  for (const t of ['provision_ledger', 'compliance_document', 'data_request', 'admin_data_access_purge_run', 'outbox']) await admin.query(`delete from ${t}`);
  blobs = new MemoryComplianceDocumentBlobs();
});

type Kind = 'CDR' | 'SUBSCRIBER' | 'REPORT';
/** 요청 하나와 그 파일. 제출했으면 대장도 있다 */
async function file(kind: Kind, o: { submitted?: boolean; ledgerHold?: string; fileHold?: string; fileKind?: string; status?: string; requestHold?: string } = {}): Promise<{ id: string; requestId: string; key: string }> {
  const requestId = randomUUID();
  const id = randomUUID();
  const key = `compliance/data-requests/${requestId}/${id}`;
  const retain = retainUntilOf(kind, SUBMITTED);
  const retainAt = retain === undefined ? null : new Date(retain);
  await seedRow(superDb, 'data_request', { id: requestId, kind, requester: 'POLICE', subjects: '[{"kind":"PHONE","value":"+821012345678"}]', data_items: '["BOOKINGS"]', retain_until: retainAt, version: 1, status: o.status ?? 'SUBMITTED', delete_hold_ref: o.requestHold ?? null });
  await seedRow(superDb, 'compliance_document', { id, owner_kind: 'DATA_REQUEST', owner_id: requestId, kind: o.fileKind ?? 'SUBMISSION_FILE', media_type: 'text/csv', size_bytes: 3, original_name: NAME, object_key: key, delete_hold_ref: o.fileHold ?? null });
  if (o.submitted !== false) await seedRow(superDb, 'provision_ledger', { request_id: requestId, submitted_at: new Date(SUBMITTED), file_sha256: Buffer.alloc(32, 7), retain_until: retainAt, delete_hold_ref: o.ledgerHold ?? null });
  await blobs.put(key, Buffer.from('a,b'));
  return { id, requestId, key };
}
const left = async () => (await admin.query('select id::text as id from compliance_document')).rows.map((r: { id: string }) => r.id).sort();
const purger = (files: { dispose(key: string): Promise<void> } = blobs, o: ConstructorParameters<typeof RequestFilePurger>[3] = {}) => new RequestFilePurger(purgeDb, files, SUBMISSION_FILES, { setRole: true, ...o });
const run = (nowMs: number, dryRun = false, p = purger()) => p.run({ nowMs, runId: randomUUID(), batchId: randomUUID(), dryRun });
const chained = async (id: string, type: string = SUBMISSION_FILE_PURGE_RECORD_TYPE) => (await new DrizzleAuditChain(superDb).entriesBetween(1, 1_000_000)).filter((e) => e.record?.recordType === type && e.record.recordId === id);
const ONE_YEAR = retainUntilOf('SUBSCRIBER', SUBMITTED)!;
const SEVEN_YEARS = retainUntilOf('CDR', SUBMITTED)!;

const originals = (files: { dispose(key: string): Promise<void> } = blobs) => new RequestFilePurger(purgeDb, files, AGENCY_ORIGINALS, { setRole: true });
const subjects = () => new RequestSubjectPurger(purgeDb, { setRole: true });
const runSubjects = (nowMs: number, dryRun = false) => subjects().run({ nowMs, runId: randomUUID(), batchId: randomUUID(), dryRun });
const named = async () => (await admin.query("select id::text as id from data_request where subjects <> '[]'::jsonb")).rows.map((r: { id: string }) => r.id).sort();

describe('기관이 보낸 원본과 대상자 값의 보존 끝 파기(PostgreSQL, D25-14)', () => {
  test('ORIGINAL ① [ASVS v5.0.0-14.2.7] 요청서와 허가서 원본은 대장의 기한이 지난 뒤 파일과 함께 지우고, 제출 파일과 신고 자료의 원본은 건드리지 않는다', async () => {
    const letter = await file('SUBSCRIBER', { fileKind: 'OFFICIAL_LETTER' });
    const warrant = await file('CDR', { fileKind: 'COURT_WARRANT' });
    const sent = await file('SUBSCRIBER');
    const report = await file('REPORT', { fileKind: 'OFFICIAL_LETTER' });
    expect(await run(ONE_YEAR, false, originals())).toEqual({ candidates: 0, purged: 0 });
    expect(await run(ONE_YEAR + 1, true, originals())).toEqual({ candidates: 1, purged: 0 });
    expect(await run(ONE_YEAR + 1, false, originals())).toEqual({ candidates: 1, purged: 1 });
    expect(blobs.objects.has(letter.key)).toBe(false);
    expect(await run(SEVEN_YEARS + 1, false, originals())).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual([sent.id, report.id].sort());
    expect([...blobs.objects.keys()].sort()).toEqual([sent.key, report.key].sort());
    expect(await chained(letter.id, AGENCY_ORIGINAL_PURGE_RECORD_TYPE)).toHaveLength(1);
    expect(await chained(warrant.id, AGENCY_ORIGINAL_PURGE_RECORD_TYPE)).toHaveLength(1);
    const { rows } = await admin.query<{ body: string }>("select convert_from(payload, 'UTF8') as body from outbox where topic = $1 order by seq", [DATA_ERASED_TOPIC]);
    expect(rows.map((r) => JSON.parse(r.body))).toEqual([letter, warrant].map((f) => expect.objectContaining({ target: 'agency-original', refs: [f.id] })));
  });

  test('ORIGINAL ② [ASVS v5.0.0-14.2.7] 거부한 요청은 요청의 기한을 따르고, 처리 중이거나 요청·대장·파일에 보류가 있으면 원본을 남긴다', async () => {
    const refused = await file('SUBSCRIBER', { fileKind: 'OFFICIAL_LETTER', submitted: false, status: 'REFUSED' });
    const kept = [
      await file('SUBSCRIBER', { fileKind: 'OFFICIAL_LETTER', submitted: false, status: 'RECEIVED' }),
      await file('SUBSCRIBER', { fileKind: 'OFFICIAL_LETTER', submitted: false, status: 'REFUSED', requestHold: randomUUID() }),
      await file('SUBSCRIBER', { fileKind: 'OFFICIAL_LETTER', ledgerHold: randomUUID() }),
      await file('SUBSCRIBER', { fileKind: 'OFFICIAL_LETTER', fileHold: randomUUID() }),
    ];
    expect(await run(SEVEN_YEARS + 1, false, originals())).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual(kept.map((f) => f.id).sort());
    expect(blobs.objects.has(refused.key)).toBe(false);
    // 요청에 건 보류는 제출 파일도 남긴다
    const heldFile = await file('SUBSCRIBER', { requestHold: randomUUID() });
    await run(SEVEN_YEARS + 1);
    expect(await left()).toContain(heldFile.id);
  });

  test('SUBJECT ① [ASVS v5.0.0-14.2.7] 끝난 요청의 대상자 값만 기한 뒤 비우고 요청 행은 남긴다. 처리 중·보류·신고 자료는 그대로다', async () => {
    const done = await file('SUBSCRIBER');
    const refused = await file('SUBSCRIBER', { submitted: false, status: 'REFUSED' });
    const kept = [
      await file('SUBSCRIBER', { submitted: false, status: 'APPROVED' }),
      await file('SUBSCRIBER', { requestHold: randomUUID() }),
      await file('SUBSCRIBER', { ledgerHold: randomUUID() }),
      await file('REPORT'),
      await file('CDR'),
    ].map((f) => f.requestId);
    expect(await runSubjects(ONE_YEAR)).toEqual({ candidates: 0, purged: 0 });
    expect(await runSubjects(ONE_YEAR + 1, true)).toEqual({ candidates: 2, purged: 0 });
    expect(await runSubjects(ONE_YEAR + 1)).toEqual({ candidates: 2, purged: 2 });
    expect(await runSubjects(ONE_YEAR + 1)).toEqual({ candidates: 0, purged: 0 });
    expect(await named()).toEqual([...kept].sort());
    expect((await admin.query('select count(*)::int as n from data_request')).rows[0].n).toBe(7);
    const [entry] = await chained(done.requestId, REQUEST_SUBJECT_PURGE_RECORD_TYPE);
    expect(JSON.stringify(entry)).not.toContain('821012345678');
    const { rows } = await admin.query<{ body: string }>("select convert_from(payload, 'UTF8') as body from outbox where topic = $1", [DATA_ERASED_TOPIC]);
    expect(rows.map((r) => JSON.parse(r.body))).toEqual([expect.objectContaining({ target: 'request-subject', refs: [done.requestId, refused.requestId].sort(), tables: [{ table: 'data_request', method: 'CLEAR' }] })]);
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
      for (const text of ['update data_request set delete_hold_ref = null', "update data_request set status = 'REFUSED'", 'delete from data_request']) await expect(job.query(text), text).rejects.toMatchObject({ code: '42501' });
    } finally {
      await job.end();
    }
  });
});

describe('제출 파일 보존 끝 파기(PostgreSQL)', () => {
  test('FILE ① [ASVS v5.0.0-14.2.7] 통신이용자정보는 1년, 통신사실확인자료는 7년이 지난 뒤에만 행과 저장소의 파일을 함께 지우고, 신고 자료와 요청서 원본은 남긴다', async () => {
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
    expect(await run(SEVEN_YEARS + 1)).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual([report.id, letter.id].sort());

    const [entry] = await chained(subscriber.id);
    expect(Object.keys(entry!.record!.payload).sort()).toEqual(['fileSha256', 'purgeBatchId', 'purgedAt', 'requestId', 'retainUntil']);
    expect(JSON.stringify(entry)).not.toContain('홍길동');
    const { rows } = await admin.query<{ body: string }>("select convert_from(payload, 'UTF8') as body from outbox where topic = $1 order by seq", [DATA_ERASED_TOPIC]);
    expect(rows.map((r) => JSON.parse(r.body))).toEqual([subscriber, cdr].map((f) => expect.objectContaining({ service: 'ops-svc', target: 'submission-file', basis: 'RETENTION_EXPIRED', refs: [f.id] })));
  });

  test('FILE ② [ASVS v5.0.0-14.2.7] 대장이나 파일에 보류 표시가 있으면 기한이 지나도 남기고, 제출하지 않은 파일은 요청의 기한으로 지운다', async () => {
    const byLedger = await file('SUBSCRIBER', { ledgerHold: randomUUID() });
    const byFile = await file('SUBSCRIBER', { submitted: false, fileHold: randomUUID() });
    const unsent = await file('SUBSCRIBER', { submitted: false });
    expect(await run(SEVEN_YEARS + 1)).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual([byLedger.id, byFile.id].sort());
    expect(blobs.objects.has(unsent.key)).toBe(false);
    await app.query('update provision_ledger set delete_hold_ref = null');
    await app.query('update compliance_document set delete_hold_ref = null');
    expect(await run(SEVEN_YEARS + 1)).toEqual({ candidates: 2, purged: 2 });
    expect(blobs.objects.size).toBe(0);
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
      await expect(job.query('update compliance_document set delete_hold_ref = null')).rejects.toMatchObject({ code: '42501' });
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
