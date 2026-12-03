// LCH-160 잔여(조치 결과서) ops 0053의 실제 PostgreSQL 18 통합 시험.
// 0053이 compliance_document_kind_check에 TAKEDOWN_REPORT를 더해, 운영 저장소(DrizzleComplianceRecords)가 결과서 메타데이터를 넣고 읽으며
// 모르는 종류는 여전히 CHECK가 막는지 본다(단위 시험 test/compliance-takedown-report.test.ts의 메모리 짝과 같은 약속).
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzleComplianceRecords, takedownReportDocumentId, type ComplianceDocumentRecord } from '../src/modules/compliance/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-03T03:00:00.000Z');

let container: PostgresContainer | undefined;
let db: Database;
let adminDb: pg.Client;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-takedown-report-it' });
  adminDb = new pg.Client({ connectionString: container.url });
  await adminDb.connect();
});
afterAll(async () => {
  await adminDb?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  container?.stop();
});

describe('LCH-160 0053 조치 결과서 문서 종류', () => {
  test('C-T16 ⑨ TAKEDOWN_REPORT 문서 메타데이터를 운영 저장소로 넣고 통보의 문서로 읽으며, 같은 문서 ID는 23505, 모르는 종류는 23514다', async () => {
    const records = new DrizzleComplianceRecords(db);
    const noticeId = randomUUID();
    const documentId = takedownReportDocumentId(`takedown-report:${noticeId}:action:${randomUUID()}`);
    const doc: ComplianceDocumentRecord = {
      documentId,
      ownerKind: 'NOTICE',
      ownerId: noticeId,
      kind: 'TAKEDOWN_REPORT',
      mediaType: 'text/csv',
      sizeBytes: 120,
      sha256: 'a'.repeat(64),
      scanStatus: 'CLEAN',
      originalName: `takedown-report-${noticeId}.csv`,
      objectKey: `compliance/notices/${noticeId}/${documentId}`,
      uploadedBy: 'SYSTEM',
      uploadedAtMs: NOW,
    };
    await records.insertDocument(doc);
    expect(await records.documentsOfOwner('NOTICE', noticeId)).toEqual([doc]);
    const dup = await records.insertDocument(doc).then(
      () => undefined,
      (e: unknown) => e as { code?: string; cause?: { code?: string } },
    );
    // 응용(TakedownReports)은 이 오류를 같은 문서의 재생으로 읽는다(드라이버가 감싸면 cause에 있다)
    expect(dup?.code ?? dup?.cause?.code).toBe('23505');
    await expect(
      adminDb.query(
        `insert into compliance_document (id, owner_kind, owner_id, kind, media_type, size_bytes, sha256, scan_status, original_name, object_key, uploaded_by, uploaded_at)
         values ($1, 'NOTICE', $2, 'ACTION_RESULT', 'text/csv', 1, decode(repeat('ab', 32), 'hex'), 'CLEAN', 'x.csv', 'k', 'SYSTEM', now())`,
        [randomUUID(), noticeId],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
