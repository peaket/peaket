// 법정 조치 PostgreSQL 18 통합 시험(C-T56·C-T57·C-T59·C-T62, FR-034·063·064, ops 0047).
// 실제 마이그레이션을 적용한 DB에 자료 요청·사고·접속기록 점검·문서를 남기고, 제출 대장·상태 전이·검사 결과를 DB에서 다시 읽는다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, fakeClock, ProblemError, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { MemoryComplianceDocumentBlobs } from '../src/modules/compliance/adapters/defaults.js';
import { DrizzleComplianceRecords } from '../src/modules/compliance/adapters/db/drizzle-compliance-records.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-11-26T03:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const identity = new FakeIdentity();
const clock = fakeClock({ now: NOW });

class Reauth {
  readonly tokens = new Map<string, { accountId: string; sessionId: string; act: string; factors: string[] }>();
  issue(accountId: string, sessionId: string): string {
    const token = `reauth-${randomUUID()}`;
    this.tokens.set(token, { accountId, sessionId, act: 'AUTHORITY_DATA', factors: ['password', 'totp', 'passkey'] });
    return token;
  }
  async verify(token: string | undefined, o: { sessionId: string; act: string }) {
    const v = token ? this.tokens.get(token) : undefined;
    if (!v || v.sessionId !== o.sessionId || v.act !== o.act) throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
    return { accountId: v.accountId, factors: v.factors };
  }
}

const reauth = new Reauth();
const blobs = new MemoryComplianceDocumentBlobs();
const extractor = { async extract() { return { bytes: Buffer.from('subject,item\naccount-1,booking\n', 'utf8'), mediaType: 'text/csv' as const }; } };
const counter = { async countRows(input: { dataItems: readonly string[] }) { return Object.fromEntries(input.dataItems.map((i) => [i, 1])); } };

let container: PostgresContainer | undefined;
let db: Database;
let adminDb: pg.Client;
let svc: Awaited<ReturnType<typeof createService>>;
let records: DrizzleComplianceRecords;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-compliance-it' });
  adminDb = new pg.Client({ connectionString: container.url });
  await adminDb.connect();
  records = new DrizzleComplianceRecords(db);
  svc = await createService({
    name: 'ops-svc-compliance-it',
    module: AppModule.register({ database: db, nowMs: NOW, compliance: { records, reauth, authorityData: counter, authorityExtractor: extractor, documentBlobs: blobs } }),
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
const post = (url: string, who: Record<string, string>, payload: unknown = {}, extra: Record<string, string> = {}) =>
  svc.http.inject({ method: 'POST', url, headers: { ...who, 'content-type': 'application/json', 'idempotency-key': randomUUID(), ...extra }, payload: JSON.stringify(payload) });
const get = (url: string, who: Record<string, string>) => svc.http.inject({ method: 'GET', url, headers: who });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

const requestBody = {
  requester: 'POLICE',
  agencyName: '서울경찰청',
  kind: 'CDR',
  receivedAt: iso(NOW - HOUR),
  dueAt: iso(NOW + 48 * HOUR),
  legalBasis: '통신비밀보호법 제13조',
  purpose: '수사',
  subjects: [{ kind: 'ACCOUNT_ID', value: 'account-1' }],
  dataItems: ['BOOKINGS'],
  checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: true },
};

function multipart(kind: string, bytes: Buffer) {
  const boundary = `----peaket${randomUUID()}`;
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="kind"\r\n\r\n${kind}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="document.pdf"\r\nContent-Type: application/pdf\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': String(payload.byteLength) } };
}

describe('법정 조치 저장소(PostgreSQL)', () => {
  test('C-T59 자료 요청이 RECEIVED→PENDING_APPROVAL→EXTRACTED→SUBMITTED로 가고 data_request·data_request_approval·provision_ledger·compliance_document에 남는다', async () => {
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    const created = await post('/v1/ops/compliance/data-requests', operator, requestBody);
    expect(created.statusCode, created.payload).toBe(201);
    const requestId = json(created).requestId as string;

    const token = reauth.issue(operator['x-user-id']!, operator['x-session-id']!);
    expect((await post(`/v1/ops/compliance/data-requests/${requestId}/extraction-requests`, operator, { dataItems: ['BOOKINGS'], reason: '예매 내역' }, { 'x-reauth-token': token })).statusCode).toBe(202);
    const approveToken = reauth.issue(commander['x-user-id']!, commander['x-session-id']!);
    const approved = await post(`/v1/ops/compliance/data-requests/${requestId}/approvals`, commander, {}, { 'x-reauth-token': approveToken });
    expect(approved.statusCode, approved.payload).toBe(200);
    expect(json(approved).status).toBe('EXTRACTED');
    const doc = (json(approved).documents as Record<string, unknown>[])[0]!;
    expect(doc.kind).toBe('SUBMISSION_FILE');
    const download = await get(`/v1/ops/compliance/documents/${doc.documentId}`, operator);
    expect(download.statusCode, download.payload).toBe(200);
    expect(download.headers['content-type']).toContain('text/csv');
    expect(download.headers['content-disposition']).toMatch(/\.csv"$/);
    expect((download as { rawPayload: Buffer }).rawPayload.toString('utf8')).toContain('account-1,booking');

    const submitted = await post(`/v1/ops/compliance/data-requests/${requestId}/submission`, operator, {
      submittedAt: iso(NOW),
      recipient: '서울경찰청',
      channel: '암호화 파일',
      fileSha256: doc.sha256,
    });
    expect(submitted.statusCode, submitted.payload).toBe(200);
    expect(json(submitted).status).toBe('SUBMITTED');

    const requestRow = (await adminDb.query('select status, submission_sha256, submitted_at, retain_until, version from data_request where id = $1', [requestId])).rows[0] as Record<string, unknown>;
    expect(requestRow.status).toBe('SUBMITTED');
    expect(Buffer.isBuffer(requestRow.submission_sha256)).toBe(true);
    expect(requestRow.version).toBe(5);
    const decisions = (await adminDb.query('select decision, requester_id, decider_id from data_request_approval where request_id = $1 order by decided_at', [requestId])).rows as Record<string, unknown>[];
    expect(decisions.map((d) => d.decision)).toEqual(['APPROVED']);
    expect(decisions[0]!.requester_id).not.toBe(decisions[0]!.decider_id);
    const ledger = (await adminDb.query('select recipient, channel, file_sha256, retain_until from provision_ledger where request_id = $1', [requestId])).rows[0] as Record<string, unknown>;
    expect(ledger.recipient).toBe('서울경찰청');
    expect(Buffer.isBuffer(ledger.file_sha256)).toBe(true);
    expect((await adminDb.query('select count(*)::int as n from compliance_document where owner_kind = $1 and owner_id = $2', ['DATA_REQUEST', requestId])).rows[0].n).toBe(1);
    // 반기 제공 현황(ADR-0679): 제출한 이 요청 하나가 그 반기에 잡힌다. 대상자를 지운 뒤에는 수를 0이 아니라 모름으로 준다
    const kst = new Date(new Date(requestRow.submitted_at as Date).getTime() + 9 * 60 * 60_000);
    const half = `${kst.getUTCFullYear()}-H${kst.getUTCMonth() < 6 ? 1 : 2}`;
    const counted = async () => json(await svc.http.inject({ method: 'GET', url: `/v1/ops/compliance/provision-statistics/${half}`, headers: operator })).items;
    expect(await counted()).toEqual([{ kind: requestBody.kind, agencyName: requestBody.agencyName, documents: 1, subjects: requestBody.subjects.length }]);
    await adminDb.query("update data_request set subjects = '[]'::jsonb, subjects_erased_at = now() where id = $1", [requestId]);
    expect(await counted()).toEqual([{ kind: requestBody.kind, agencyName: requestBody.agencyName, documents: 1, subjects: null }]);
  });

  test('FR-063-S6 사고의 판단·신고 기록·종결과 의무 기한이 security_incident·incident_filing에 남는다', async () => {
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    const created = await post('/v1/ops/compliance/incidents', operator, { kind: 'INTRUSION', awareAt: iso(NOW - HOUR), sensitiveOrUnique: true, externalAccess: true, summary: '공격' });
    expect(created.statusCode, created.payload).toBe(201);
    const incidentId = json(created).incidentId as string;
    expect((await post(`/v1/ops/compliance/incidents/${incidentId}/determination`, commander, { outcome: 'APPLICABLE', reason: '중대 영향' })).statusCode).toBe(200);
    for (const duty of ['KISA_REPORT_24H', 'USER_NOTICE', 'RELIEF_14D']) {
      expect((await post(`/v1/ops/compliance/incidents/${incidentId}/filings`, operator, { duty, channel: '기관', doneAt: iso(NOW), summary: duty })).statusCode).toBe(201);
    }
    expect((await post(`/v1/ops/compliance/incidents/${incidentId}/closure`, operator, {})).statusCode).toBe(200);
    const row = (await adminDb.query('select status, decision, decided_by, closed_at, duties, version from security_incident where id = $1', [incidentId])).rows[0] as Record<string, unknown>;
    expect(row.status).toBe('CLOSED');
    expect(row.decision).toBe('APPLICABLE');
    expect(row.decided_by).toBe(commander['x-user-id']);
    expect(Array.isArray(row.duties)).toBe(true);
    expect((await adminDb.query('select count(*)::int as n from incident_filing where incident_id = $1', [incidentId])).rows[0].n).toBe(3);
  });

  test('C-T24·C-T60 접속기록 점검 완료와 이상 건 종결이 access_review·access_finding에 남는다', async () => {
    const commander = identity.ops('commander');
    const other = randomUUID();
    const reviewId = randomUUID();
    const findingId = randomUUID();
    await records.insertAccessReview({ reviewId, period: '2026-11', windowFromMs: NOW - 30 * 24 * HOUR, windowToMs: NOW, reviewerId: commander['x-user-id']!, dueAtMs: NOW + 4 * 24 * HOUR, version: 1, createdAtMs: NOW, updatedAtMs: NOW });
    await records.insertAccessFinding({ findingId, reviewId, rule: 'MANUAL_REVIEW', subjectAccountId: other, detectedAtMs: NOW, selfReviewDemo: false, version: 1, createdAtMs: NOW, updatedAtMs: NOW });
    expect((await post(`/v1/ops/compliance/access-reviews/${reviewId}/completion`, commander)).statusCode).toBe(200);
    expect((await post(`/v1/ops/compliance/access-findings/${findingId}/resolution`, commander, { reason: '업무상 조회', action: 'NONE' })).statusCode).toBe(200);
    const review = (await adminDb.query('select completed_at from access_review where id = $1', [reviewId])).rows[0] as Record<string, unknown>;
    expect(review.completed_at).not.toBeNull();
    const finding = (await adminDb.query('select reason, action, closed_by, closed_at from access_finding where id = $1', [findingId])).rows[0] as Record<string, unknown>;
    expect(finding).toMatchObject({ reason: '업무상 조회', action: 'NONE', closed_by: commander['x-user-id'] });
    expect(finding.closed_at).not.toBeNull();
  });

  test('C-T56 PDF 원본 메타데이터가 compliance_document에 남고, 바이트는 DB에 없다', async () => {
    const operator = identity.ops('operator');
    const created = await post('/v1/ops/compliance/notices', operator, { requester: 'AGENCY', agencyName: '한국콘텐츠진흥원', receivedAt: iso(NOW - HOUR), deadline: 'H24', reviewIds: [randomUUID()] });
    const noticeId = json(created).noticeId as string;
    const form = multipart('OFFICIAL_LETTER', Buffer.from('%PDF-1.7\n%%EOF\n', 'utf8'));
    const up = await svc.http.inject({ method: 'POST', url: `/v1/ops/compliance/notices/${noticeId}/documents`, headers: { ...operator, ...form.headers }, payload: form.payload });
    expect(up.statusCode, up.payload).toBe(201);
    const documentId = json(up).documentId as string;
    const row = (await adminDb.query('select kind, media_type, size_bytes, sha256, scan_status, object_key, original_name from compliance_document where id = $1', [documentId])).rows[0] as Record<string, unknown>;
    expect(row).toMatchObject({ kind: 'OFFICIAL_LETTER', media_type: 'application/pdf', scan_status: 'PENDING' });
    expect(Buffer.isBuffer(row.sha256)).toBe(true);
    expect(String(row.object_key)).toContain(documentId);
    const columns = (await adminDb.query("select column_name from information_schema.columns where table_name = 'compliance_document'")).rows as { column_name: string }[];
    expect(columns.map((c) => c.column_name)).not.toContain('bytes');
    await records.saveDocumentScan(documentId, 'CLEAN');
    const down = await get(`/v1/ops/compliance/documents/${documentId}`, operator);
    expect(down.statusCode, down.payload).toBe(200);
    expect(down.headers['content-disposition']).toContain('attachment');
  });

  test('C-T57 모양이 틀린 ID도 404다(DB 형 오류가 500으로 새지 않는다)', async () => {
    const operator = identity.ops('operator');
    expect((await get('/v1/ops/compliance/data-requests/not-a-uuid', operator)).statusCode).toBe(404);
    expect((await get('/v1/ops/compliance/incidents/not-a-uuid', operator)).statusCode).toBe(404);
    expect((await get('/v1/ops/compliance/documents/not-a-uuid', operator)).statusCode).toBe(404);
    expect((await get('/v1/ops/compliance/notices/not-a-uuid', operator)).statusCode).toBe(404);
  });
});
