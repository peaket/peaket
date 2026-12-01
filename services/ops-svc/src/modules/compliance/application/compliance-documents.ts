// 법정 원본·제출 파일 유스케이스(F-07-11, FR-033·034, control-tower §9, ADR-0159 결정 9).
// 올리기는 PDF만(확장자 .pdf와 첫 바이트 %PDF-, 20MB [가정]), 압축 파일은 415다. 검사 전에는 내려받기를 409로 막는다.
// 바이트는 DB에 넣지 않고 Blob 포트에 둔다. 검사 결과가 CLEAN일 때만 내려준다.
import { createHash } from 'node:crypto';
import { ProblemError, uuidv7, type Clock } from '@peaket/platform';
import {
  COMPLIANCE_DOCUMENT_UPLOAD_KINDS,
  downloadFileName,
  objectKeyOf,
  sanitizeFileName,
  validatePdfUpload,
  type ComplianceDocumentOwnerKind,
  type ComplianceDocumentUploadKind,
} from '../domain/compliance-document.js';
import type { ComplianceAudit, ComplianceDocumentBlobs, ComplianceDocumentScanner, ComplianceRecordsStore, ComplianceNoticeStore } from '../domain/ports.js';
import { documentView } from './compliance-views.js';

export interface ComplianceDocumentActor {
  readonly accountId: string;
  readonly role: string;
}

export interface DocumentUploadForm {
  readonly kind?: string;
  readonly fileName?: string;
  readonly contentType?: string;
  readonly bytes?: Uint8Array;
}

export interface ComplianceDocumentsDeps {
  readonly records: ComplianceRecordsStore;
  readonly notices: ComplianceNoticeStore;
  readonly blobs: ComplianceDocumentBlobs;
  readonly scanner: ComplianceDocumentScanner;
  readonly audit: ComplianceAudit;
  readonly clock: Clock;
}

export interface DownloadedDocument {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
  readonly fileName: string;
  readonly contentType: string;
}

const notFound = (): ProblemError => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const invalidBody = (detail: string): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다', detail });
const notReady = (scanStatus: string): ProblemError =>
  new ProblemError({
    type: 'compliance-document-not-ready',
    status: 409,
    title: scanStatus === 'THREAT' ? '악성 코드가 발견되어 내려받기를 막았습니다' : '악성 코드 검사가 아직 끝나지 않았습니다',
  });
const storageUnavailable = (): ProblemError => new ProblemError({ type: 'compliance-document-storage-unavailable', status: 503, title: '법정 원본 저장소를 쓸 수 없습니다', retryAfterSeconds: 5 });

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const emit = async (audit: ComplianceAudit, input: Parameters<NonNullable<ComplianceAudit['event']>>[0]): Promise<void> => {
  if (audit.event) await audit.event(input);
};

export class ComplianceDocuments {
  constructor(private readonly d: ComplianceDocumentsDeps) {}

  async upload(ownerKind: ComplianceDocumentOwnerKind, ownerId: string, form: DocumentUploadForm, actor: ComplianceDocumentActor): Promise<unknown> {
    if (!form.kind || !(COMPLIANCE_DOCUMENT_UPLOAD_KINDS as readonly string[]).includes(form.kind)) throw invalidBody('kind는 OFFICIAL_LETTER 또는 COURT_WARRANT여야 합니다');
    if (!form.bytes || form.bytes.byteLength === 0) throw invalidBody('원본 파일이 없습니다');
    if (ownerKind === 'NOTICE' && !(await this.d.notices.findNotice(ownerId))) throw notFound();
    if (ownerKind === 'DATA_REQUEST' && !(await this.d.records.findDataRequest(ownerId))) throw notFound();

    const fileName = sanitizeFileName(form.fileName ?? 'upload.pdf');
    const rejection = validatePdfUpload({ name: form.fileName ?? '', bytes: form.bytes });
    if (rejection) throw new ProblemError({ type: rejection.type, status: rejection.status, title: rejection.title, ...(rejection.detail ? { detail: rejection.detail } : {}) });

    const now = this.d.clock.now();
    const documentId = uuidv7(this.d.clock);
    const key = objectKeyOf(ownerKind, ownerId, documentId);
    try {
      await this.d.blobs.put(key, form.bytes);
    } catch (e) {
      if (e instanceof ProblemError) throw e;
      throw storageUnavailable();
    }
    const record = {
      documentId,
      ownerKind,
      ownerId,
      kind: form.kind as ComplianceDocumentUploadKind,
      mediaType: 'application/pdf' as const,
      sizeBytes: form.bytes.byteLength,
      sha256: sha256Of(form.bytes),
      scanStatus: 'PENDING' as const,
      originalName: fileName,
      objectKey: key,
      uploadedBy: actor.accountId,
      uploadedAtMs: now,
    };
    await this.d.records.insertDocument(record);
    await emit(this.d.audit, {
      action: 'DOCUMENT_UPLOADED',
      recordId: documentId,
      actorId: actor.accountId,
      role: actor.role,
      atMs: now,
      detail: { ownerKind, ownerId, kind: record.kind, sizeBytes: record.sizeBytes, sha256: record.sha256 },
    });
    return documentView(record);
  }

  /** 검사 작업이 부르는 경계. 지금 배경 작업에는 연결하지 않았다(검사 엔진이 붙기 전에는 PENDING 그대로) */
  async scan(documentId: string): Promise<unknown> {
    const doc = await this.d.records.findDocument(documentId);
    if (!doc) throw notFound();
    if (doc.scanStatus !== 'PENDING') return documentView(doc);
    const bytes = await this.d.blobs.get(doc.objectKey);
    if (!bytes) throw storageUnavailable();
    const status = await this.d.scanner.scan({ key: doc.objectKey, bytes, mediaType: doc.mediaType });
    if (status === 'PENDING') return documentView(doc);
    await this.d.records.saveDocumentScan(documentId, status);
    await emit(this.d.audit, { action: 'DOCUMENT_SCANNED', recordId: documentId, actorId: 'SYSTEM', role: 'system', atMs: this.d.clock.now(), detail: { scanStatus: status } });
    return documentView({ ...doc, scanStatus: status });
  }

  async download(documentId: string, actor: ComplianceDocumentActor): Promise<DownloadedDocument> {
    const doc = await this.d.records.findDocument(documentId);
    if (!doc) throw notFound();
    if (doc.scanStatus !== 'CLEAN') throw notReady(doc.scanStatus);
    let bytes: Uint8Array | undefined;
    try {
      bytes = await this.d.blobs.get(doc.objectKey);
    } catch (e) {
      if (e instanceof ProblemError) throw e;
      throw storageUnavailable();
    }
    if (!bytes) throw storageUnavailable();
    await emit(this.d.audit, { action: 'DOCUMENT_DOWNLOADED', recordId: documentId, actorId: actor.accountId, role: actor.role, atMs: this.d.clock.now(), detail: { kind: doc.kind } });
    return {
      bytes,
      mediaType: doc.mediaType,
      fileName: downloadFileName(doc),
      contentType: doc.mediaType === 'text/csv' ? 'text/csv; charset=utf-8' : doc.mediaType,
    };
  }
}
