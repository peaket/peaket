// F-04-14 증거 묶음 응답의 모양: 목록 한 줄, 상세, 내보내기.
import type { CustodyRecord, EvidenceBundleRecord, EvidenceExportRecord } from '../domain/fraud-evidence.js';
import { iso } from './iso.js';

/** 확인을 기다리는 보존 끝 요청. 확인하는 사람이 근거를 보고 정하므로 목록에도 싣는다(파일을 여는 열람이 아니다) */
const holdEndRequestOf = (b: EvidenceBundleRecord): Record<string, unknown> | null =>
  b.holdEndConfirmedBy !== null || b.holdEndRequestedBy === null ? null : { requestedBy: b.holdEndRequestedBy, requestedAt: iso(b.holdEndRequestedAtMs), basis: b.holdEndBasis };

export function summaryView(b: EvidenceBundleRecord): Record<string, unknown> {
  return {
    bundleId: b.bundleId,
    caseId: b.caseId,
    status: b.status,
    manifestSha256: b.manifestSha256,
    holdReason: b.holdReason,
    holdEndRequest: holdEndRequestOf(b),
    holdEndedAt: iso(b.holdEndedAtMs),
    createdAt: iso(b.createdAtMs),
  };
}

export function bundleView(b: EvidenceBundleRecord, custody: readonly CustodyRecord[]): Record<string, unknown> {
  return {
    bundleId: b.bundleId,
    caseId: b.caseId,
    status: b.status,
    snapshotHash: b.snapshotHash,
    manifestSha256: b.manifestSha256,
    s3Prefix: b.s3Prefix,
    files: b.files.map((f) => ({ name: f.name, sha256: f.sha256, sizeBytes: f.sizeBytes })),
    holdReason: b.holdReason,
    holdEndRequest: holdEndRequestOf(b),
    holdEndedAt: iso(b.holdEndedAtMs),
    custody: custody.map((r) => ({ seq: r.seq, action: r.action, actorId: r.actorId, reason: r.reason, occurredAt: iso(r.occurredAtMs) })),
    createdAt: iso(b.createdAtMs),
  };
}

export function exportView(e: EvidenceExportRecord): Record<string, unknown> {
  return {
    exportId: e.exportId,
    kind: e.kind,
    dataRequestId: e.dataRequestId,
    documentId: e.documentId,
    sha256: e.sha256,
    rows: e.rows,
    createdAt: iso(e.createdAtMs),
  };
}
