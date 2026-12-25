// 법정 원본·제출 파일 유스케이스(F-07-11, FR-033·034, control-tower §9, ADR-0159 결정 9).
// 올리기는 PDF만(확장자 .pdf와 첫 바이트 %PDF-, 20MB [가정]), 압축 파일은 415다. 검사 전에는 내려받기를 409로 막는다.
// 바이트는 DB에 넣지 않고 Blob 포트에 둔다. 검사 결과가 CLEAN일 때만 내려준다.
// 법정 자료 제출 파일(SUBMISSION_FILE)을 내려받을 때마다 관리 계정 개인정보 열람 기록(admin_data_access DATA_EXPORT·DATA_REQUEST)을
// 행 + 체인 한 트랜잭션으로 남기고, 남기지 못하면 바이트를 주지 않고 503이다(C-T19 ①, F-03-8-ops-retry 감독 결정 R-5).
// 법정 원본(공문 PDF)은 대상자 자료가 아니라 남기지 않는다 [가정].
import { createHash } from 'node:crypto';
import { ProblemError, uuidv7, type Clock } from '@peaket/platform';
import { accessLogRetainUntil, type AdminDataAccessRow, type AdminDataAccessStore } from '../../audit/index.js';
import {
  COMPLIANCE_DOCUMENT_UPLOAD_KINDS,
  downloadFileName,
  objectKeyOf,
  sanitizeFileName,
  validatePdfUpload,
  type ComplianceDocumentOwnerKind,
  type ComplianceDocumentRecord,
  type ComplianceDocumentUploadKind,
} from '../domain/compliance-document.js';
import type { ComplianceAlerts, ComplianceAudit, ComplianceDocumentBlobs, ComplianceDocumentScanner, ComplianceRecordsStore, ComplianceNoticeStore } from '../domain/ports.js';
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
  /** 관리 계정 개인정보 열람 기록. 없으면(앱 조립 밖 시험) 제출 파일 내려받기도 기록 없이 준다 */
  readonly dataAccess?: AdminDataAccessStore;
  /** 긴급 통신사실확인 요청이 열려 있는가(PEAKET_EMERGENCY_CDR, ADR-0549). 없으면 닫힘 */
  readonly emergencyOpen?: boolean;
  /** 악성 코드가 발견된 원본의 SEV2(C-T56 ⑥). 없으면 경보를 열지 않는다 */
  readonly alerts?: ComplianceAlerts;
}

export interface DownloadedDocument {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
  readonly fileName: string;
  readonly contentType: string;
}

const notFound = (): ProblemError => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const invalidBody = (detail: string): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다', detail });
const emergencyClosed = (): ProblemError => new ProblemError({ type: 'data-request-state-conflict', status: 409, title: '지금 자료 요청 상태에서는 할 수 없습니다', detail: '긴급 요청이 닫혀 있습니다(전기통신사업자 지위 확인 전)' });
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

  /**
   * 법정 원본을 Blob에 두고 검사 대기(PENDING) 기록을 만든다. PDF만 받고(압축은 415), 검사가 CLEAN이 되기 전에는 내려받기를 막는다.
   * Blob 쓰기 실패는 503이다. 그 뒤의 기록·감사 쓰기 실패는 그대로 던지며, 이때 바이트만 남을 수 있다.
   */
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

  /**
   * 문서 하나의 검사 결과를 읽어 적는다. 결과가 아직 없으면 PENDING 그대로다.
   * '위협 있음'은 경보를 먼저 열고 결과를 적는다: 거꾸로면 경보가 실패했을 때 다시 열 기회가 없다(같은 문서의 경보는 한 건이다)
   */
  async scan(documentId: string): Promise<unknown> {
    const doc = await this.d.records.findDocument(documentId);
    if (!doc) throw notFound();
    if (doc.scanStatus !== 'PENDING') return documentView(doc);
    const status = await this.d.scanner.scan({ key: doc.objectKey });
    if (status === 'PENDING') return documentView(doc);
    if (status === 'THREAT') {
      await this.d.alerts?.handle({
        eventKey: documentId,
        kind: 'compliance-document-threat',
        severity: 'SEV2',
        source: 'compliance',
        reason: '기관이 보낸 원본 파일에서 악성 코드가 발견되어 내려받기를 막았습니다',
        detail: { ownerKind: doc.ownerKind, ownerId: doc.ownerId, documentKind: doc.kind },
      });
    }
    // 두 파드가 함께 봤으면 먼저 적은 쪽만 감사 기록을 남긴다
    if (await this.d.records.saveDocumentScan(documentId, status)) {
      await emit(this.d.audit, { action: 'DOCUMENT_SCANNED', recordId: documentId, actorId: 'SYSTEM', role: 'system', atMs: this.d.clock.now(), detail: { scanStatus: status } });
    }
    return documentView((await this.d.records.findDocument(documentId)) ?? doc);
  }

  /** 검사 대기인 문서를 한 바퀴 다시 본다. 하나가 실패해도 나머지는 본다 */
  async scanPending(limit = 100): Promise<{ checked: number; decided: number; failed: number }> {
    const pending = await this.d.records.pendingDocuments(limit);
    let decided = 0;
    let failed = 0;
    for (const d of pending) {
      try {
        const view = (await this.scan(d.documentId)) as { scanStatus?: string };
        if (view.scanStatus !== 'PENDING') decided += 1;
      } catch {
        failed += 1;
      }
    }
    return { checked: pending.length, decided, failed };
  }

  /** sourceIp는 받는 층이 입구 규칙으로 고른 손님 주소다. 제출 파일의 열람 기록에만 쓴다(응답·로그에 싣지 않는다) */
  async download(documentId: string, actor: ComplianceDocumentActor, o: { readonly sourceIp: string }): Promise<DownloadedDocument> {
    const doc = await this.d.records.findDocument(documentId);
    if (!doc) throw notFound();
    if (doc.scanStatus !== 'CLEAN') throw notReady(doc.scanStatus);
    if (doc.kind === 'SUBMISSION_FILE' && doc.ownerKind === 'DATA_REQUEST' && this.d.emergencyOpen !== true) {
      // 설정을 닫은 뒤에는 아직 내지 않은 긴급 요청의 제출 파일도 내려받지 못한다(ADR-0549)
      const request = await this.d.records.findDataRequest(doc.ownerId);
      if (request?.emergency && request.status !== 'SUBMITTED') throw emergencyClosed();
    }
    let bytes: Uint8Array | undefined;
    try {
      bytes = await this.d.blobs.get(doc.objectKey);
    } catch (e) {
      if (e instanceof ProblemError) throw e;
      throw storageUnavailable();
    }
    if (!bytes) throw storageUnavailable();
    if (doc.kind === 'SUBMISSION_FILE') await this.#recordExport(doc, actor, o.sourceIp);
    await emit(this.d.audit, { action: 'DOCUMENT_DOWNLOADED', recordId: documentId, actorId: actor.accountId, role: actor.role, atMs: this.d.clock.now(), detail: { kind: doc.kind } });
    return {
      bytes,
      mediaType: doc.mediaType,
      fileName: downloadFileName(doc),
      contentType: doc.mediaType === 'text/csv' ? 'text/csv; charset=utf-8' : doc.mediaType,
    };
  }

  /**
   * 제출 파일 한 번 내려받기 = admin_data_access 행 하나(DATA_EXPORT·DATA_REQUEST). filter에는 요청·문서 ID와 항목·기간만 두고 대상자 값은 넣지 않는다.
   * 접속지가 없거나 요청을 못 찾거나 기록이 conflict·실패면 503으로 닫는다(기록 없이 내보내지 않는다)
   */
  async #recordExport(doc: ComplianceDocumentRecord, actor: ComplianceDocumentActor, sourceIp: string): Promise<void> {
    if (!this.d.dataAccess) return;
    const request = doc.ownerKind === 'DATA_REQUEST' ? await this.d.records.findDataRequest(doc.ownerId) : undefined;
    if (!request || sourceIp.trim() === '') throw storageUnavailable();
    const x = request.extraction;
    const periodFromMs = x?.periodFromMs ?? request.periodFromMs;
    const periodToMs = x?.periodToMs ?? request.periodToMs;
    const now = this.d.clock.now();
    const row: AdminDataAccessRow = {
      id: uuidv7(this.d.clock),
      adminAccountId: actor.accountId,
      actorRole: actor.role,
      promoterId: null,
      action: 'DATA_EXPORT',
      targetKind: 'DATA_REQUEST',
      eventId: null,
      filter: {
        requestId: request.requestId,
        documentId: doc.documentId,
        items: [...(x?.dataItems ?? request.dataItems)],
        periodFrom: periodFromMs === undefined ? null : new Date(periodFromMs).toISOString(),
        periodTo: periodToMs === undefined ? null : new Date(periodToMs).toISOString(),
      },
      occurredAtMs: now,
      reason: x?.reason ?? null,
      // 대상자 수 [가정]: 요청서에 적힌 대상자 식별값 수(파일의 행 수가 아니다)
      targetCount: request.subjects.length,
      format: doc.mediaType === 'text/csv' ? 'CSV' : null,
      sourceIp,
      sourceService: 'ops-svc',
      recordedAtMs: now,
      retainUntilMs: accessLogRetainUntil(now),
    };
    let result: Awaited<ReturnType<AdminDataAccessStore['record']>>;
    try {
      result = await this.d.dataAccess.record(row);
    } catch {
      throw storageUnavailable();
    }
    if (result === 'conflict') throw storageUnavailable();
  }
}
