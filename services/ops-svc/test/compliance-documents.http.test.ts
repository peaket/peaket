// 법정 원본·제출 파일 묶음의 HTTP 경계(C-T56, FR-033·034, control-tower §9 '자료 추출 및 법정 대장 관리',
// openapi notices/{noticeId}/documents·data-requests/{requestId}/documents·documents/{documentId}).
// PDF만(확장자 .pdf + 첫 바이트 %PDF-), 20MB [가정], 압축 파일 415. 검사 전(PENDING)·위협(THREAT)은 내려받기 409.
// 바이트는 DB가 아니라 Blob 포트(시험은 메모리)에 둔다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryComplianceRecords } from '../src/modules/compliance/adapters/memory-compliance-records.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-11-26T03:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const identity = new FakeIdentity();
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'utf8');

class Audit {
  readonly calls: { action: string; recordId: string; actorId: string }[] = [];
  async record() {}
  async event(input: { action: string; recordId: string; actorId: string }) {
    this.calls.push(input);
  }
}

let svc: Awaited<ReturnType<typeof createService>>;
let records: MemoryComplianceRecords;
let audit: Audit;
const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

async function harness() {
  const clock = fakeClock({ now: NOW });
  records = new MemoryComplianceRecords();
  audit = new Audit();
  svc = await createService({
    name: 'ops-svc-compliance-documents',
    module: AppModule.register({ memory: true, compliance: { records, audit } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);
}

const iso = (ms: number) => new Date(ms).toISOString();
const postJson = (url: string, who: Record<string, string>, payload: unknown) =>
  svc.http.inject({ method: 'POST', url, headers: { ...who, 'content-type': 'application/json', 'idempotency-key': randomUUID() }, payload: JSON.stringify(payload) });

function multipart(fields: Record<string, string>, file: { name: string; type: string; bytes: Buffer } | { name: string; type: string; bytes: Buffer }[] | undefined) {
  const boundary = `----peaket${randomUUID()}`;
  const parts: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  const files = file === undefined ? [] : Array.isArray(file) ? file : [file];
  for (const f of files) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${f.name}"\r\nContent-Type: ${f.type}\r\n\r\n`));
    parts.push(f.bytes);
    parts.push(Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  const payload = Buffer.concat(parts);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': String(payload.byteLength) } };
}

const upload = (url: string, who: Record<string, string>, form: ReturnType<typeof multipart>) =>
  svc.http.inject({ method: 'POST', url, headers: { ...who, ...form.headers }, payload: form.payload });
const get = (url: string, who: Record<string, string>) => svc.http.inject({ method: 'GET', url, headers: who });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

async function notice(operator: Record<string, string>): Promise<string> {
  const r = await postJson('/v1/ops/compliance/notices', operator, { requester: 'AGENCY', agencyName: '한국콘텐츠진흥원', receivedAt: iso(NOW - HOUR), deadline: 'H24', reviewIds: [randomUUID()], summary: '통보' });
  expect(r.statusCode, r.payload).toBe(201);
  return json(r).noticeId as string;
}

async function dataRequest(operator: Record<string, string>): Promise<string> {
  const r = await postJson('/v1/ops/compliance/data-requests', operator, {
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
  });
  expect(r.statusCode, r.payload).toBe(201);
  return json(r).requestId as string;
}

describe('법정 원본 문서', () => {
  test('C-T56 ① PDF를 올리면 PENDING으로 받고, CLEAN이 된 뒤에만 attachment로 내려준다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const noticeId = await notice(operator);
    const form = multipart({ kind: 'OFFICIAL_LETTER' }, { name: '공문.pdf', type: 'application/pdf', bytes: PDF });
    const up = await upload(`/v1/ops/compliance/notices/${noticeId}/documents`, operator, form);
    expect(up.statusCode, up.payload).toBe(201);
    const doc = json(up);
    expect(doc).toMatchObject({ kind: 'OFFICIAL_LETTER', mediaType: 'application/pdf', sizeBytes: PDF.byteLength, scanStatus: 'PENDING' });
    expect(doc.sha256).toMatch(/^[0-9a-f]{64}$/);

    expect((await get(`/v1/ops/compliance/documents/${doc.documentId}`, operator)).statusCode).toBe(409);
    const noticeView = json(await get(`/v1/ops/compliance/notices/${noticeId}`, operator));
    expect((noticeView.documents as Record<string, unknown>[])[0]).toMatchObject({ documentId: doc.documentId, scanStatus: 'PENDING' });

    await records.saveDocumentScan(doc.documentId as string, 'CLEAN');
    const down = await get(`/v1/ops/compliance/documents/${doc.documentId}`, operator);
    expect(down.statusCode, down.payload).toBe(200);
    expect(down.headers['content-type']).toContain('application/pdf');
    expect(down.headers['x-content-type-options']).toBe('nosniff');
    expect(down.headers['cache-control']).toBe('no-store');
    expect(down.headers['content-disposition']).toMatch(/^attachment; filename="OFFICIAL-LETTER-[0-9a-f-]+-\d{8}\.pdf"$/);
    expect(Buffer.compare((down as { rawPayload: Buffer }).rawPayload, PDF)).toBe(0);
    expect(audit.calls.map((c) => c.action)).toEqual(expect.arrayContaining(['DOCUMENT_UPLOADED', 'DOCUMENT_DOWNLOADED']));

    const threatDoc = json(await upload(`/v1/ops/compliance/notices/${noticeId}/documents`, operator, multipart({ kind: 'OFFICIAL_LETTER' }, { name: 'threat.pdf', type: 'application/pdf', bytes: PDF })));
    await records.saveDocumentScan(threatDoc.documentId as string, 'THREAT');
    expect((await get(`/v1/ops/compliance/documents/${threatDoc.documentId}`, operator)).statusCode).toBe(409);
  });

  test('C-T56 ② 자료 요청서·법원 허가서도 같은 규칙으로 올리고 요청 상세 documents에 보인다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const requestId = await dataRequest(operator);
    const up = await upload(`/v1/ops/compliance/data-requests/${requestId}/documents`, operator, multipart({ kind: 'COURT_WARRANT' }, { name: 'warrant.pdf', type: 'application/pdf', bytes: PDF }));
    expect(up.statusCode, up.payload).toBe(201);
    expect(json(up)).toMatchObject({ kind: 'COURT_WARRANT', scanStatus: 'PENDING' });
    const detail = json(await get(`/v1/ops/compliance/data-requests/${requestId}`, operator));
    expect(detail.documents).toEqual([expect.objectContaining({ kind: 'COURT_WARRANT', scanStatus: 'PENDING' })]);
  });

  test('C-T56 ③ PDF가 아니거나 압축 파일이면 415, 20MB를 넘으면 413, 파일이 없으면 400이다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const noticeId = await notice(operator);
    const url = `/v1/ops/compliance/notices/${noticeId}/documents`;
    const notPdf = await upload(url, operator, multipart({ kind: 'OFFICIAL_LETTER' }, { name: 'letter.pdf', type: 'application/pdf', bytes: Buffer.from('not a pdf') }));
    expect(notPdf.statusCode).toBe(415);
    expect(json(notPdf)).toMatchObject({ type: expect.stringContaining('compliance-document-type-invalid') });
    const wrongExt = await upload(url, operator, multipart({ kind: 'OFFICIAL_LETTER' }, { name: 'letter.txt', type: 'application/pdf', bytes: PDF }));
    expect(wrongExt.statusCode).toBe(415);
    const zip = await upload(url, operator, multipart({ kind: 'OFFICIAL_LETTER' }, { name: 'letter.pdf', type: 'application/pdf', bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]) }));
    expect(zip.statusCode).toBe(415);
    const big = Buffer.concat([PDF, Buffer.alloc(20 * 1024 * 1024 + 1 - PDF.byteLength)]);
    const tooBig = await upload(url, operator, multipart({ kind: 'OFFICIAL_LETTER' }, { name: 'big.pdf', type: 'application/pdf', bytes: big }));
    expect(tooBig.statusCode).toBe(413);
    expect((await upload(url, operator, multipart({ kind: 'OFFICIAL_LETTER' }, undefined))).statusCode).toBe(400);
    expect((await upload(url, operator, multipart({ kind: 'SUBMISSION_FILE' }, { name: 'x.pdf', type: 'application/pdf', bytes: PDF }))).statusCode).toBe(400);
    expect((await upload(url, operator, multipart({}, { name: 'x.pdf', type: 'application/pdf', bytes: PDF }))).statusCode).toBe(400);
  });

  test('C-T56 ④ 권한: operator 미만과 CS는 올리기·내려받기가 403이다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const noticeId = await notice(operator);
    const form = multipart({ kind: 'OFFICIAL_LETTER' }, { name: 'letter.pdf', type: 'application/pdf', bytes: PDF });
    for (const role of ['viewer', 'cs_agent', 'cs_lead'] as const) {
      expect((await upload(`/v1/ops/compliance/notices/${noticeId}/documents`, identity.ops(role), form)).statusCode).toBe(403);
    }
    const doc = json(await upload(`/v1/ops/compliance/notices/${noticeId}/documents`, identity.ops('commander'), form));
    await records.saveDocumentScan(doc.documentId as string, 'CLEAN');
    for (const role of ['viewer', 'cs_agent', 'cs_lead'] as const) {
      expect((await get(`/v1/ops/compliance/documents/${doc.documentId}`, identity.ops(role))).statusCode).toBe(403);
    }
  });

  test('C-T56 ⑤ 없는 통보·자료 요청·문서는 404다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const missing = randomUUID();
    const form = multipart({ kind: 'OFFICIAL_LETTER' }, { name: 'letter.pdf', type: 'application/pdf', bytes: PDF });
    expect((await upload(`/v1/ops/compliance/notices/${missing}/documents`, operator, form)).statusCode).toBe(404);
    expect((await upload(`/v1/ops/compliance/data-requests/${missing}/documents`, operator, form)).statusCode).toBe(404);
    expect((await get(`/v1/ops/compliance/documents/${missing}`, operator)).statusCode).toBe(404);
  });
});
