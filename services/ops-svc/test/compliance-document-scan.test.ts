// 법정 원본 악성 코드 검사(ADR-0579)의 판정·켜기 규칙·정비 바퀴. 실제 태그 왕복은 test-int/compliance-documents-s3.int.test.ts가 본다.
import { describe, expect, test, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { ComplianceDocuments, complianceScannerFromEnv, evidenceCaptureScannerFromEnv, MemoryComplianceDocumentBlobs, MemoryComplianceNoticeStore, MemoryComplianceRecords, S3TagDocumentScanner, scanStatusOfTag } from '../src/modules/compliance/index.js';

const NOW = Date.parse('2026-12-25T03:00:00.000Z');

function harness(verdictOf: (key: string) => Promise<'PENDING' | 'CLEAN' | 'THREAT'>, alert = async (): Promise<void> => undefined) {
  const records = new MemoryComplianceRecords();
  const audits: Record<string, unknown>[] = [];
  const documents = new ComplianceDocuments({
    records,
    notices: new MemoryComplianceNoticeStore(),
    blobs: new MemoryComplianceDocumentBlobs(),
    scanner: { scan: ({ key }) => verdictOf(key) },
    audit: { event: async (e: Record<string, unknown>) => void audits.push(e) } as never,
    clock: fakeClock({ now: NOW }),
    alerts: { handle: alert, resolve: async () => undefined } as never,
  });
  const add = async (n: number) => {
    const documentId = randomUUID();
    await records.insertDocument({ documentId, ownerKind: 'DATA_REQUEST', ownerId: randomUUID(), kind: 'OFFICIAL_LETTER', mediaType: 'application/pdf', sizeBytes: 1, sha256: 'a'.repeat(64), scanStatus: 'PENDING', originalName: 'a.pdf', objectKey: `k-${n}`, uploadedBy: 'u', uploadedAtMs: NOW + n });
    return documentId;
  };
  return { records, documents, audits, add, statusOf: async (id: string) => (await records.findDocument(id))!.scanStatus };
}

describe('법정 원본 악성 코드 검사', () => {
  test('C-T56 [ASVS v5.0.0-5.4.3] 위협 없음 태그만 CLEAN이고, 없거나 실패·미지원·모르는 태그는 PENDING이다', async () => {
    expect(['NO_THREATS_FOUND', 'THREATS_FOUND', 'UNSUPPORTED', 'ACCESS_DENIED', 'FAILED', '', undefined].map(scanStatusOfTag)).toEqual(['CLEAN', 'THREAT', 'PENDING', 'PENDING', 'PENDING', 'PENDING', 'PENDING']);
    const scanner = new S3TagDocumentScanner({ bucket: 'b', client: { send: vi.fn(async () => ({ TagSet: [{ Key: 'other', Value: 'NO_THREATS_FOUND' }] })) } as never });
    expect(await scanner.scan({ key: 'k' })).toBe('PENDING');
  });

  test('C-T56 검사기는 켠다고 적었을 때만 켜지고, 모르는 값이나 버킷 없는 켜기는 시작을 막는다', () => {
    expect(complianceScannerFromEnv({})).toBeUndefined();
    expect(complianceScannerFromEnv({ PEAKET_COMPLIANCE_SCANNER: 'off', PEAKET_COMPLIANCE_BUCKET: 'b' })).toBeUndefined();
    expect(complianceScannerFromEnv({ PEAKET_COMPLIANCE_SCANNER: 's3-tag', PEAKET_COMPLIANCE_BUCKET: 'b' })).toBeInstanceOf(S3TagDocumentScanner);
    expect(() => complianceScannerFromEnv({ PEAKET_COMPLIANCE_SCANNER: 's3-tag' })).toThrow(/PEAKET_COMPLIANCE_BUCKET/);
    expect(() => complianceScannerFromEnv({ PEAKET_COMPLIANCE_SCANNER: 'on' })).toThrow(/off나 s3-tag/);
  });

  test('FX-T19 조사 화면의 캡처 검사기는 따로 켜고, 격리 버킷이 있어야 한다. 법정 원본을 켠 것으로 켜지지 않는다', () => {
    expect(evidenceCaptureScannerFromEnv({ PEAKET_COMPLIANCE_SCANNER: 's3-tag', PEAKET_EVIDENCE_QUARANTINE_BUCKET: 'q' })).toBeUndefined();
    expect(evidenceCaptureScannerFromEnv({ PEAKET_EVIDENCE_SCANNER: 's3-tag', PEAKET_EVIDENCE_QUARANTINE_BUCKET: 'q' })).toBeInstanceOf(S3TagDocumentScanner);
    expect(() => evidenceCaptureScannerFromEnv({ PEAKET_EVIDENCE_SCANNER: 's3-tag', PEAKET_COMPLIANCE_BUCKET: 'b' })).toThrow(/PEAKET_EVIDENCE_QUARANTINE_BUCKET/);
    expect(() => evidenceCaptureScannerFromEnv({ PEAKET_EVIDENCE_SCANNER: 'on' })).toThrow(/off나 s3-tag/);
  });

  test('C-T56 ⑥ 한 바퀴는 검사 대기만 올린 순서로 보고, 하나를 읽지 못해도 나머지를 끝내며, 못 읽은 것은 검사 대기에 남는다', async () => {
    const seen: string[] = [];
    const h = harness(async (key) => {
      seen.push(key);
      if (key === 'k-2') throw new Error('s3 down');
      return key === 'k-1' ? 'CLEAN' : key === 'k-3' ? 'THREAT' : 'PENDING';
    });
    const [d4, d1, d3, d2] = [await h.add(4), await h.add(1), await h.add(3), await h.add(2)];
    expect(await h.documents.scanPending()).toEqual({ checked: 4, decided: 2, failed: 1 });
    expect(seen).toEqual(['k-1', 'k-2', 'k-3', 'k-4']);
    expect(await Promise.all([d1, d2, d3, d4].map(h.statusOf))).toEqual(['CLEAN', 'PENDING', 'THREAT', 'PENDING']);
    seen.length = 0;
    await h.documents.scanPending();
    expect(seen).toEqual(['k-2', 'k-4']);
  });

  test("C-T56 ⑥ [ASVS v5.0.0-16.3.4] '위협 있음' 경보를 열지 못하면 검사 대기로 남아 다음 바퀴가 경보를 다시 연다", async () => {
    const alert = vi.fn(async (): Promise<void> => undefined).mockRejectedValueOnce(new Error('db down'));
    const h = harness(async () => 'THREAT', alert);
    const id = await h.add(1);
    expect(await h.documents.scanPending()).toMatchObject({ decided: 0, failed: 1 });
    expect(await h.statusOf(id)).toBe('PENDING');
    expect(await h.documents.scanPending()).toMatchObject({ decided: 1, failed: 0 });
    expect([await h.statusOf(id), alert.mock.calls.length]).toEqual(['THREAT', 2]);
  });

  test('C-T56 두 파드가 같은 문서를 함께 봐도 감사 기록은 하나다', async () => {
    const h = harness(async () => 'CLEAN');
    const id = await h.add(1);
    await Promise.all([h.documents.scan(id), h.documents.scan(id)]);
    expect(h.audits.map((a) => a.action)).toEqual(['DOCUMENT_SCANNED']);
  });
});
