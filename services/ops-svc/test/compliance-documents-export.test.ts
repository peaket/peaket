// 법정 자료 제출 파일 내려받기의 개인정보 열람 기록(C-T19 ①, docs/features/control-tower.md §14 C-T19 ①, docs/data.md admin_data_access
// DATA_EXPORT·DATA_REQUEST, 계획 docs/review/plans/F-03-8-ops-retry.md §3.5·§5, 감독 결정 R-5).
// 관리 계정이 제출 파일(SUBMISSION_FILE)을 내려받을 때마다 admin_data_access 행 하나와 감사 체인 기록 하나를 남기고, 기록이 실패하면 503으로 닫는다.
// 법정 원본(공문 PDF) 내려받기는 남기지 않는다 [가정].
//
// 약속(.claude/skills/peaket-test-antipatterns):
// - HTTP 경계(createService + ComplianceModule.register, 실제 인증 가드·컨트롤러)로 GET /v1/ops/compliance/documents/{documentId}를 부른다.
//   열람 기록은 진짜 MemoryAdminDataAccessStore(+ MemoryAuditChain)이고, 실패 흉내만 같은 포트를 구현한 가짜다.
// - 제출 파일은 진짜 DataRequests 흐름(접수 → 추출 요청 → 승인)과 진짜 AuthorityExtraction으로 만든다. 가짜는 원천 포트·재인증·시계뿐이다.
import 'reflect-metadata';
import { Writable } from 'node:stream';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, describe, expect, test } from 'vitest';
import {
  ADMIN_DATA_ACCESS_RECORD_TYPE,
  MemoryAdminDataAccessStore,
  MemoryAuditChain,
  accessLogRetainUntil,
  type AdminDataAccessRecordResult,
  type AdminDataAccessRow,
  type AdminDataAccessStore,
} from '../src/modules/audit/index.js';
import {
  AuditCompliance,
  AuthorityExtraction,
  ComplianceDocuments,
  ComplianceModule,
  DataRequests,
  MemoryComplianceDocumentBlobs,
  MemoryComplianceRecords,
} from '../src/modules/compliance/index.js';
import { actor, FakeAccountSource, HOUR, iso, NOW, P_FROM, P_TO, quietLog, REASON, reauth, T1, T1_PHONE, T2 } from './data-request-retry-support.js';
import { FakeIdentity } from './support.js';

const identity = new FakeIdentity();
const CLIENT_IP = '203.0.113.50';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'utf8');
const T2_EMAIL = 't2@example.com';

/** 열람 기록 포트의 실패 흉내: 던지거나 conflict를 돌려준다 */
class BrokenAccessStore implements AdminDataAccessStore {
  calls = 0;
  constructor(private readonly mode: 'throw' | 'conflict') {}
  async record(): Promise<AdminDataAccessRecordResult> {
    this.calls += 1;
    if (this.mode === 'throw') throw new Error('CANARY-ACCESS-LOG-DOWN');
    return 'conflict';
  }
  async between(): Promise<readonly AdminDataAccessRow[]> {
    return [];
  }
}

const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

async function harness(dataAccess: AdminDataAccessStore) {
  const clock = fakeClock({ now: NOW });
  const chain = new MemoryAuditChain();
  const records = new MemoryComplianceRecords();
  const blobs = new MemoryComplianceDocumentBlobs();
  const extraction = new AuthorityExtraction({ sources: { accounts: new FakeAccountSource() }, clock, log: quietLog });
  const logs: string[] = [];
  const svc = await createService({
    name: 'ops-svc-compliance-documents-export',
    module: ComplianceModule.register({
      storage: 'memory',
      records,
      audit: new AuditCompliance(chain),
      reauth,
      documentBlobs: blobs,
      authorityData: extraction,
      authorityExtractor: extraction,
      dataAccess,
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: new Writable({
      write(chunk: Buffer, _enc, cb) {
        logs.push(chunk.toString('utf8'));
        cb();
      },
    }),
    adminAuthz: identity,
  });
  opened.push(svc);

  // 승인까지(원천이 살아 있어 승인 안에서 EXTRACTED). 대상자 둘(T1 계정 ID, T2 계정 ID)
  const dataRequests = svc.app!.get(DataRequests);
  const { requestId } = await dataRequests.create(
    {
      requester: 'POLICE',
      agencyName: '서울경찰청',
      kind: 'SUBSCRIBER',
      receivedAt: iso(NOW - HOUR),
      dueAt: iso(NOW + 72 * HOUR),
      legalBasis: '전기통신사업법 제83조 제3항',
      purpose: '수사',
      subjects: [
        { kind: 'ACCOUNT_ID', value: T1 },
        { kind: 'ACCOUNT_ID', value: T2 },
      ],
      dataItems: ['SUBSCRIBER_INFO'],
      periodFrom: iso(P_FROM),
      periodTo: iso(P_TO),
      checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: false },
    },
    actor('operator'),
    'ct19-key',
  );
  const operator = actor('operator');
  await dataRequests.requestExtraction(requestId, { dataItems: ['SUBSCRIBER_INFO'], periodFrom: iso(P_FROM), periodTo: iso(P_TO), reason: REASON }, operator, operator.accountId);
  const commander = actor('commander');
  await dataRequests.approve(requestId, commander, commander.accountId);
  const submission = (await records.documentsOfOwner('DATA_REQUEST', requestId)).filter((d) => d.kind === 'SUBMISSION_FILE');
  expect(submission).toHaveLength(1);

  // 같은 요청의 법정 원본(공문 PDF), 검사 끝(CLEAN)
  const letter = (await svc.app!.get(ComplianceDocuments).upload('DATA_REQUEST', requestId, { kind: 'OFFICIAL_LETTER', fileName: '공문.pdf', contentType: 'application/pdf', bytes: PDF }, { accountId: operator.accountId, role: 'operator' })) as {
    documentId: string;
  };
  await records.saveDocumentScan(letter.documentId, 'CLEAN');

  const download = (who: Record<string, string>, documentId: string) =>
    svc.http.inject({ method: 'GET', url: `/v1/ops/compliance/documents/${documentId}`, headers: who, remoteAddress: CLIENT_IP });
  return { svc, chain, records, blobs, logs, requestId, submission: submission[0]!, letterId: letter.documentId, download };
}

const accessEntries = (chain: MemoryAuditChain) => chain.entries.filter((e) => e.recordType === ADMIN_DATA_ACCESS_RECORD_TYPE);
const msOf = (v: unknown) => (typeof v === 'number' || typeof v === 'string' ? new Date(v).getTime() : Number.NaN);

describe('C-T19 ① 제출 파일 내려받기의 개인정보 열람 기록(DATA_EXPORT)', () => {
  test('C-T19 ① ⓐ operator가 제출 파일을 내려받으면 admin_data_access 행 하나(DATA_EXPORT·DATA_REQUEST·접속지·사유·대상자 수·CSV)와 체인 기록 하나가 남고, filter·로그·체인에 대상자 값이 없다', async () => {
    // 열람 기록 저장소가 쓰는 체인을 본다
    const chain = new MemoryAuditChain();
    const store = new MemoryAdminDataAccessStore(chain);
    const h = await harness(store);
    const operator = identity.ops('operator');

    const r = await h.download(operator, h.submission.documentId);
    expect(r.statusCode, r.payload).toBe(200);
    expect(Buffer.compare(r.rawPayload, Buffer.from((await h.blobs.get(h.submission.objectKey))!))).toBe(0);

    expect(store.rows).toHaveLength(1);
    const row = store.rows[0]!;
    expect(row).toMatchObject({
      adminAccountId: operator['x-user-id'],
      actorRole: 'operator',
      promoterId: null,
      action: 'DATA_EXPORT',
      targetKind: 'DATA_REQUEST',
      eventId: null,
      reason: REASON,
      targetCount: 2,
      format: 'CSV',
      sourceIp: CLIENT_IP,
      sourceService: 'ops-svc',
      occurredAtMs: NOW,
      retainUntilMs: accessLogRetainUntil(NOW),
    });
    expect(row.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(Object.keys(row.filter).sort()).toEqual(['documentId', 'items', 'periodFrom', 'periodTo', 'requestId']);
    expect(row.filter).toMatchObject({ requestId: h.requestId, documentId: h.submission.documentId, items: ['SUBSCRIBER_INFO'] });
    expect({ from: msOf(row.filter.periodFrom), to: msOf(row.filter.periodTo) }).toEqual({ from: P_FROM, to: P_TO });

    // 체인 기록 하나, 그 record_id가 행 ID이고 payload는 행 해시뿐이다
    const entries = accessEntries(chain);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.recordId).toBe(row.id);
    expect(entries[0]!.record.payload).toEqual({ rowSha256: expect.stringMatching(/^[0-9a-f]{64}$/) });

    // 대상자 값(계정 ID·전화·이메일)이 filter·체인·서비스 로그 어디에도 없다
    const places = { filter: JSON.stringify(row.filter), chain: JSON.stringify(entries), logs: h.logs.join('\n') };
    for (const [place, text] of Object.entries(places)) {
      for (const secret of [T1, T2, T1_PHONE, T2_EMAIL]) expect({ place, secret, found: text.includes(secret) }).toEqual({ place, secret, found: false });
    }

    // 내려받을 때마다 하나씩(commander도 같다)
    const commander = identity.ops('commander');
    expect((await h.download(commander, h.submission.documentId)).statusCode).toBe(200);
    expect(store.rows.map((x) => [x.action, x.actorRole])).toEqual([
      ['DATA_EXPORT', 'operator'],
      ['DATA_EXPORT', 'commander'],
    ]);
    expect(accessEntries(chain)).toHaveLength(2);
  });

  test('C-T19 ① ⓐ 법정 원본(공문 PDF) 내려받기는 열람 기록을 남기지 않는다(양성 짝: 같은 무대에서 제출 파일은 남긴다)', async () => {
    const store = new MemoryAdminDataAccessStore(new MemoryAuditChain());
    const h = await harness(store);
    const operator = identity.ops('operator');
    const pdf = await h.download(operator, h.letterId);
    expect(pdf.statusCode, pdf.payload).toBe(200);
    expect(Buffer.compare(pdf.rawPayload, PDF)).toBe(0);
    expect(store.rows).toHaveLength(0);

    expect((await h.download(operator, h.submission.documentId)).statusCode).toBe(200);
    expect(store.rows.map((x) => x.action)).toEqual(['DATA_EXPORT']);
  });

  test.each(['throw', 'conflict'] as const)('C-T19 ① ⓑ 열람 기록이 실패하면(%s) 제출 파일 내려받기는 503이고 파일 바이트를 돌려주지 않는다(PDF 원본은 그대로 200)', async (mode) => {
    const broken = new BrokenAccessStore(mode);
    const h = await harness(broken);
    const operator = identity.ops('operator');
    const bytes = Buffer.from((await h.blobs.get(h.submission.objectKey))!);
    expect(bytes.byteLength).toBeGreaterThan(0);

    const r = await h.download(operator, h.submission.documentId);
    expect(r.statusCode, r.payload).toBe(503);
    expect(broken.calls).toBe(1);
    expect(r.headers['content-type']).toContain('application/problem+json');
    expect(r.rawPayload.includes(bytes)).toBe(false);
    expect(r.payload).not.toContain(T1);
    expect(r.payload).not.toContain('CANARY-ACCESS-LOG-DOWN');

    // 양성 짝: 기록을 남기지 않는 법정 원본은 같은 무대에서 그대로 내려받는다
    const pdf = await h.download(operator, h.letterId);
    expect(pdf.statusCode, pdf.payload).toBe(200);
    expect(broken.calls).toBe(1);
  });
});
