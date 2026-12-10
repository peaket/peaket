// 통보 조치 결과서 유스케이스(LCH-160 잔여 G-11, control-tower §9 '게시물 차단 및 증적 생성', C-T16·C-T22, ADR-0400 결정 5~7).
// 차단·철회가 커밋된 뒤 자동으로 한 번 만들고(실패해도 차단·철회는 그대로), operator·commander가 다시 만들 수 있다(같은 내용 자동 숨김이 뒤에 생기므로).
// 원천은 ops 통보·조치 기록과 core-svc 내부 통보 결과 조회다. 파일은 ComplianceDocumentBlobs에 두고 메타데이터는 compliance_document(TAKEDOWN_REPORT)다.
import { createHash } from 'node:crypto';
import { ProblemError, type Clock } from '@peaket/platform';
import { objectKeyOf, type ComplianceDocumentRecord } from '../domain/compliance-document.js';
import type { ComplianceNoticeRecord } from '../domain/compliance-notice.js';
import { buildTakedownReportCsv, takedownReportDocumentId } from '../domain/takedown-report.js';
import type { ComplianceAudit, ComplianceCore, ComplianceDocumentBlobs, ComplianceDocumentStore, ComplianceNoticeStore } from '../domain/ports.js';
import { documentView, type ComplianceDocumentView } from './compliance-views.js';

export interface TakedownReportsDeps {
  readonly notices: ComplianceNoticeStore;
  readonly core: ComplianceCore;
  readonly documents: ComplianceDocumentStore;
  readonly blobs: ComplianceDocumentBlobs;
  readonly audit: ComplianceAudit;
  readonly clock: Clock;
}

export interface TakedownReportActor {
  readonly accountId: string;
  readonly role: string;
}

const notFound = (): ProblemError => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
// 이름의 제목은 목록(openapi x-peaket-problem-types)과 같게 두고 이 유스케이스의 까닭은 detail에 둔다(PRF-192)
const conflict = (): ProblemError =>
  new ProblemError({ type: 'compliance-notice-conflict', status: 409, title: '지금 통보 상태에서는 할 수 없습니다', detail: '아직 차단하지 않은 통보에는 조치 결과서가 없습니다' });
const invalidKey = (): ProblemError => new ProblemError({ type: 'idempotency-key-invalid', status: 400, title: '멱등 키(Idempotency-Key)가 없거나 형식이 맞지 않습니다' });
const coreUnavailable = (): ProblemError =>
  new ProblemError({ type: 'compliance-core-unavailable', status: 503, title: 'core-svc 통보 경로에 닿지 못했습니다', detail: 'core-svc 통보 결과 조회에 닿지 못했습니다', retryAfterSeconds: 5 });
const storageUnavailable = (): ProblemError => new ProblemError({ type: 'compliance-document-storage-unavailable', status: 503, title: '법정 원본 저장소를 쓸 수 없습니다', retryAfterSeconds: 5 });
const isUniqueViolation = (e: unknown): boolean => {
  const code = (e as { code?: unknown } | undefined)?.code ?? (e as { cause?: { code?: unknown } } | undefined)?.cause?.code;
  return code === '23505';
};

export class TakedownReports {
  constructor(private readonly d: TakedownReportsDeps) {}

  /**
   * 다시 만들기(openapi createOpsComplianceNoticeActionReport). 같은 계정·같은 키는 같은 문서를 돌려준다.
   * 없는 통보 404, 아직 차단하지 않은 통보 409, core 결과 조회 실패 503, 파일 저장 실패 503
   */
  async create(noticeId: string, actor: TakedownReportActor, rawKey: string | undefined): Promise<ComplianceDocumentView> {
    if (!rawKey) throw invalidKey();
    const n = await this.d.notices.findNotice(noticeId);
    if (!n) throw notFound();
    if (n.status === 'OPEN') throw conflict();
    const documentId = takedownReportDocumentId(`takedown-report:${noticeId}:${actor.accountId}:${rawKey}`);
    const existing = await this.d.documents.findDocument(documentId);
    if (existing) return documentView(existing);
    return documentView(await this.#generate(n, documentId, actor));
  }

  /**
   * 차단·철회가 커밋된 뒤 자동으로 한 번 만든다(control-tower §9 '증적 보고서도 자동으로 만든다'). 던지지 않는다:
   * 실패하면 undefined이고 차단·철회 결과는 그대로다(다시 만들기로 메운다)
   */
  async afterAction(noticeId: string, actionId: string): Promise<ComplianceDocumentRecord | undefined> {
    try {
      const n = await this.d.notices.findNotice(noticeId);
      if (!n || n.status === 'OPEN') return undefined;
      const documentId = takedownReportDocumentId(`takedown-report:${noticeId}:action:${actionId}`);
      return (await this.d.documents.findDocument(documentId)) ?? (await this.#generate(n, documentId, { accountId: 'SYSTEM', role: 'system' }));
    } catch {
      return undefined;
    }
  }

  async #generate(n: ComplianceNoticeRecord, documentId: string, actor: TakedownReportActor): Promise<ComplianceDocumentRecord> {
    const read = this.d.core.noticeReport?.bind(this.d.core);
    if (!read) throw coreUnavailable();
    let reviews;
    try {
      reviews = (await read(n.noticeId))?.reviews ?? [];
    } catch {
      throw coreUnavailable();
    }
    const actions = await this.d.notices.actionsOf(n.noticeId);
    const bytes = buildTakedownReportCsv({ notice: { noticeId: n.noticeId, receivedAtMs: n.receivedAtMs }, actions, reviews });
    const now = this.d.clock.now();
    const key = objectKeyOf('NOTICE', n.noticeId, documentId);
    try {
      await this.d.blobs.put(key, bytes);
    } catch (e) {
      if (e instanceof ProblemError) throw e;
      throw storageUnavailable();
    }
    const record: ComplianceDocumentRecord = {
      documentId,
      ownerKind: 'NOTICE',
      ownerId: n.noticeId,
      kind: 'TAKEDOWN_REPORT',
      mediaType: 'text/csv',
      sizeBytes: bytes.byteLength,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      // 서버가 만든 파일이라 악성 코드 검사 대상이 아니다(제출 파일 SUBMISSION_FILE과 같다)
      scanStatus: 'CLEAN',
      originalName: `takedown-report-${n.noticeId}.csv`,
      objectKey: key,
      uploadedBy: actor.accountId,
      uploadedAtMs: now,
    };
    try {
      await this.d.documents.insertDocument(record);
    } catch (e) {
      // 같은 문서 ID를 다른 요청이 먼저 넣었다: 그 문서를 돌려준다
      if (isUniqueViolation(e)) {
        const again = await this.d.documents.findDocument(documentId);
        if (again) return again;
      }
      throw e;
    }
    if (this.d.audit.event) {
      await this.d.audit.event({
        action: 'TAKEDOWN_REPORT_CREATED',
        recordId: documentId,
        actorId: actor.accountId,
        role: actor.role,
        atMs: now,
        detail: { noticeId: n.noticeId, sha256: record.sha256, actions: actions.length, reviews: reviews.length },
      });
    }
    return record;
  }
}
