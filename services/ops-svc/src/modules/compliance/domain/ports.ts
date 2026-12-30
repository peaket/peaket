// compliance 모듈의 포트(F-07-11). 저장소·core-svc 내부 호출·감사·재인증·파일 저장을 바깥으로 분리한다.
import type { ProvisionStatisticsReader } from './provision-statistics.js';
import type { ComplianceDocumentKind, ComplianceDocumentMediaType, ComplianceDocumentOwnerKind, ComplianceDocumentRecord, ComplianceScanStatus } from './compliance-document.js';
import type { ComplianceAction, ComplianceActionRecord, ComplianceNoticeRecord, ComplianceStatus } from './compliance-notice.js';
import type { AccessFindingRecord, AccessReviewRecord } from './access-review.js';
import type { DataItemKind, DataRequestDecision, DataRequestDecisionRecord, DataRequestExtraction, DataRequestKind, DataRequestRecord, DataRequestStatus, ProvisionLedgerRecord } from './data-request.js';
import type { IncidentDuty, IncidentFilingRecord, IncidentRecord, IncidentStatus } from './incident.js';

export interface ComplianceNoticeListQuery {
  readonly status?: ComplianceStatus;
  readonly sort: 'DUE_ASC' | 'LATEST';
  readonly cursor?: string;
  readonly limit: number;
}

export interface ComplianceNoticeListResult {
  readonly items: readonly ComplianceNoticeRecord[];
  readonly nextCursor: string | null;
}

/** 통보 상태·시각 고치기. 차단·철회가 한 트랜잭션에 쓸 칸만 둔다 */
export type ComplianceNoticePatch = Partial<Pick<ComplianceNoticeRecord, 'status' | 'takenDownAtMs' | 'withdrawnAtMs' | 'updatedAtMs'>>;

export interface ComplianceNoticeStore {
  insertNotice(n: ComplianceNoticeRecord): Promise<void>;
  findNotice(noticeId: string): Promise<ComplianceNoticeRecord | undefined>;
  /** 등록한 계정과 Idempotency-Key로 찾는다(계정별 멱등 범위) */
  findByIdempotency(requestedBy: string, idempotencyKey: string): Promise<ComplianceNoticeRecord | undefined>;
  listNotices(q: ComplianceNoticeListQuery): Promise<ComplianceNoticeListResult>;
  updateNotice(noticeId: string, patch: ComplianceNoticePatch): Promise<void>;
  insertAction(a: ComplianceActionRecord): Promise<void>;
  findAction(noticeId: string, action: ComplianceAction, idempotencyKey: string): Promise<ComplianceActionRecord | undefined>;
  actionsOf(noticeId: string): Promise<readonly ComplianceActionRecord[]>;
  /**
   * 통보 등록과 감사 적재를 한 트랜잭션으로 남긴다(운영 Drizzle). 감사가 실패하면 통보도 남기지 않고
   * `ComplianceAuditUnavailable`을 던진다. 구현이 없으면 응용이 감사 → 등록 차례로 쓴다(메모리·시험).
   */
  insertNoticeWithAudit?(n: ComplianceNoticeRecord, audit: ComplianceAuditInput): Promise<void>;
  /**
   * 차단·철회의 상태 변경·조치 기록·감사 적재를 한 트랜잭션으로 남긴다(운영 Drizzle).
   * 감사가 실패하면 상태·조치도 남기지 않고 `ComplianceAuditUnavailable`을 던진다.
   */
  recordNoticeActionWithAudit?(noticeId: string, patch: ComplianceNoticePatch, action: ComplianceActionRecord, audit: ComplianceAuditInput): Promise<void>;
}

/** 감사 적재가 실패해 통보 쓰기를 되돌린 경우. 응용이 503으로 바꾼다 */
export class ComplianceAuditUnavailable extends Error {
  constructor(readonly why: string) {
    super(`통보 감사 기록을 남기지 못했습니다: ${why}`);
    this.name = 'ComplianceAuditUnavailable';
  }
}

export interface DataRequestListQuery {
  readonly statuses?: readonly DataRequestStatus[];
  readonly sort: 'DUE_ASC' | 'LATEST';
  readonly cursor?: string;
  readonly limit: number;
  /** 증거 묶음을 기다리는 건을 뺀다(다시 뽑기가 앞쪽을 이런 건에 빼앗기지 않게) */
  readonly excludeAwaitingBundle?: boolean;
}

export interface DataRequestListResult {
  readonly items: readonly DataRequestRecord[];
  readonly nextCursor: string | null;
}

export interface DataRequestStore {
  insertDataRequest(r: DataRequestRecord): Promise<void>;
  findDataRequest(requestId: string): Promise<DataRequestRecord | undefined>;
  findDataRequestByIdempotency(requestedBy: string, idempotencyKey: string): Promise<DataRequestRecord | undefined>;
  listDataRequests(q: DataRequestListQuery): Promise<DataRequestListResult>;
  /** 판(version)이 같을 때만 저장한다. 다르면 false */
  saveDataRequest(next: DataRequestRecord, expectedVersion: number): Promise<boolean>;
  insertDataRequestDecision(d: DataRequestDecisionRecord): Promise<void>;
  decisionsOf(requestId: string): Promise<readonly DataRequestDecisionRecord[]>;
  decisionsOfRequests(requestIds: readonly string[]): Promise<readonly DataRequestDecisionRecord[]>;
  /** 상태 전이와 결정 기록을 한 트랜잭션으로 남긴다. 판이 다르면 false */
  decideDataRequest(next: DataRequestRecord, decision: DataRequestDecisionRecord, expectedVersion: number): Promise<boolean>;
  insertProvisionLedger(l: ProvisionLedgerRecord): Promise<void>;
  findProvisionLedger(requestId: string): Promise<ProvisionLedgerRecord | undefined>;
  findProvisionLedgers(requestIds: readonly string[]): Promise<readonly ProvisionLedgerRecord[]>;
  /** 제출 기록과 제공 대장 행을 한 트랜잭션으로 남긴다. 판이 다르면 false이고 대장 행도 쓰지 않는다 */
  submitDataRequest(next: DataRequestRecord, ledger: ProvisionLedgerRecord, expectedVersion: number): Promise<boolean>;
  /** 추출 완료(EXTRACTED)와 제출 파일 메타데이터를 한 트랜잭션으로 남긴다. 판이 다르면 false */
  extractDataRequest(next: DataRequestRecord, document: ComplianceDocumentRecord, expectedVersion: number): Promise<boolean>;
  /**
   * 뽑지 못해 APPROVED에 머문 건의 요약(지표용, control-tower §16 자료 추출 줄). 건수와 머문 시간은 증거 묶음을 기다리는 건을 빼고, 제출 기한은 그런 건도 넣는다. 머문 시간은 승인 결정 시각(data_request_approval APPROVED의 decided_at)부터 잰다.
   * 다시 뽑기의 선점이 updatedAt을 바꾸므로 updatedAt으로 재지 않는다. 건이 없으면 두 시각은 null이다
   */
  approvedExtractionBacklog(): Promise<ApprovedExtractionBacklog>;
}

export interface ApprovedExtractionBacklog {
  readonly count: number;
  /** 가장 이른 승인 결정 시각 */
  readonly oldestApprovedAtMs: number | null;
  /** 가장 이른 제출 기한 */
  readonly earliestDueAtMs: number | null;
}

/** 뽑기 한 번의 결과 값(감독 결정 R-3: 정본 제안 넷 + 파일 저장소·문서 기록 실패 storage-error) */
export type DataRequestExtractResult = 'ok' | 'source-error' | 'out-of-scope' | 'over-limit' | 'storage-error';

/** 뽑기 결과 신호(ops_data_request_extract_total{result}). 승인 안 바로 뽑기와 다시 뽑기 모두 한 번씩 부른다 */
export interface DataRequestExtractSignals {
  extracted(result: DataRequestExtractResult): void;
}

export interface IncidentListQuery {
  readonly statuses?: readonly IncidentStatus[];
}

export interface IncidentStore {
  insertIncident(i: IncidentRecord): Promise<void>;
  findIncident(incidentId: string): Promise<IncidentRecord | undefined>;
  findIncidentByIdempotency(createdBy: string, idempotencyKey: string): Promise<IncidentRecord | undefined>;
  listIncidents(q: IncidentListQuery): Promise<readonly IncidentRecord[]>;
  saveIncident(next: IncidentRecord, expectedVersion: number): Promise<boolean>;
  insertIncidentFiling(f: IncidentFilingRecord): Promise<void>;
  filingsOf(incidentId: string): Promise<readonly IncidentFilingRecord[]>;
  filingsOfIncidents(incidentIds: readonly string[]): Promise<readonly IncidentFilingRecord[]>;
}

export interface AccessReviewListQuery {
  readonly period?: string;
}

export interface AccessReviewStore {
  insertAccessReview(r: AccessReviewRecord): Promise<void>;
  findAccessReview(reviewId: string): Promise<AccessReviewRecord | undefined>;
  listAccessReviews(q: AccessReviewListQuery): Promise<readonly AccessReviewRecord[]>;
  saveAccessReview(next: AccessReviewRecord, expectedVersion: number): Promise<boolean>;
  /** 매일 탐지가 읽은 끝을 다음 점검의 window_from으로 넘긴다(판·완료 시각은 바꾸지 않는다) */
  advanceAccessReviewWindow(reviewId: string, windowToMs: number): Promise<void>;
  insertAccessFinding(f: AccessFindingRecord): Promise<void>;
  findAccessFinding(findingId: string): Promise<AccessFindingRecord | undefined>;
  findingsOfReview(reviewId: string): Promise<readonly AccessFindingRecord[]>;
  findingsOfReviews(reviewIds: readonly string[]): Promise<readonly AccessFindingRecord[]>;
  saveAccessFinding(next: AccessFindingRecord, expectedVersion: number): Promise<boolean>;
}

export interface ComplianceDocumentStore {
  insertDocument(d: ComplianceDocumentRecord): Promise<void>;
  findDocument(documentId: string): Promise<ComplianceDocumentRecord | undefined>;
  documentsOfOwner(ownerKind: ComplianceDocumentOwnerKind, ownerId: string): Promise<readonly ComplianceDocumentRecord[]>;
  documentsOfOwners(ownerKind: ComplianceDocumentOwnerKind, ownerIds: readonly string[]): Promise<readonly ComplianceDocumentRecord[]>;
  /** 검사 대기인 문서를 올린 순서로 limit개까지 */
  pendingDocuments(limit: number): Promise<readonly ComplianceDocumentRecord[]>;
  /** 검사 결과만 바꾼다. 이미 CLEAN·THREAT이면 바꾸지 않고 false다 */
  saveDocumentScan(documentId: string, scanStatus: ComplianceScanStatus): Promise<boolean>;
}

/** 한 저장소가 자료 요청·사고·접속기록 점검·문서 메타데이터를 모두 맡는다(메모리 시험과 Drizzle 운영) */
export interface ComplianceRecordsStore extends DataRequestStore, IncidentStore, AccessReviewStore, ComplianceDocumentStore, ProvisionStatisticsReader {}

export interface ComplianceApplyInput {
  readonly noticeId: string;
  readonly reviewIds: readonly string[];
  readonly receivedAt: string;
  readonly deadline: 'H24' | 'H10';
  readonly reason: string;
}
export interface ComplianceApplyResult {
  readonly applied: number;
  readonly skipped: number;
  readonly deadlineAt: string;
}
export interface ComplianceWithdrawInput {
  readonly noticeId: string;
  readonly reason: string;
}
export interface ComplianceWithdrawResult {
  readonly restored: number;
  readonly sameContentRestored: number;
  readonly fingerprintsCleared: number;
}

/**
 * core-svc 내부 통보 결과 조회(GET /internal/v1/reviews/notice-takedowns/{noticeId})의 답. 그 통보로 가린 후기(NOTICE)와
 * 같은 지문의 같은 내용 자동 숨김(SAME_CONTENT)이다. 본문·작성자는 싣지 않는다(C-T22, LCH-160 조치 결과서의 원천)
 */
export interface ComplianceNoticeReport {
  readonly noticeId: string;
  readonly reviews: readonly {
    readonly reviewId: string;
    /** SAME_AUTHOR는 통보받은 글쓴이의 다른 후기 가운데 같은 공연의 것(ADR-0548) */
    readonly reason: 'NOTICE' | 'SAME_CONTENT' | 'SAME_AUTHOR';
    readonly fingerprint: string;
    readonly hiddenAt: string;
    readonly restoredAt: string | null;
  }[];
  readonly counts: { readonly notice: number; readonly sameContent: number; readonly restored: number; readonly activeSameContent: number };
}

/** core-svc 내부 통보 경로(F-07-11). 답하지 않으면 응용이 503으로 닫는다 */
export interface ComplianceCore {
  applyNotice(input: ComplianceApplyInput): Promise<ComplianceApplyResult>;
  withdrawNotice(input: ComplianceWithdrawInput): Promise<ComplianceWithdrawResult>;
  /**
   * 통보 결과 조회(LCH-160 조치 결과서). 가린 후기가 하나도 없으면(core 404) undefined다.
   * 없거나 실패하면 조치 결과서를 만들지 못한다(다시 만들기는 503)
   */
  noticeReport?(noticeId: string): Promise<ComplianceNoticeReport | undefined>;
}

export interface ComplianceAuditInput {
  readonly action: 'NOTICE_CREATED' | 'NOTICE_VIEWED' | 'NOTICE_TAKEN_DOWN' | 'NOTICE_WITHDRAWN';
  readonly noticeId: string;
  readonly actorId: string;
  readonly role: string;
  readonly atMs: number;
}

export const COMPLIANCE_EVENT_ACTIONS = [
  'DATA_REQUEST_CREATED',
  'DATA_REQUEST_REFUSED',
  'DATA_REQUEST_VIEWED',
  'DATA_REQUEST_EXTRACTION_REQUESTED',
  'DATA_REQUEST_APPROVED',
  'DATA_REQUEST_REJECTED',
  'DATA_REQUEST_EXPIRED',
  'DATA_REQUEST_EXTRACTED',
  'DATA_REQUEST_SUBMITTED',
  'DATA_REQUEST_DISPOSAL_DEMANDED',
  'DOCUMENT_UPLOADED',
  'DOCUMENT_DOWNLOADED',
  'DOCUMENT_SCANNED',
  'SECURITY_INCIDENT_CREATED',
  'SECURITY_INCIDENT_VIEWED',
  'SECURITY_INCIDENT_DETERMINED',
  'SECURITY_INCIDENT_FILING_RECORDED',
  'SECURITY_INCIDENT_CLOSED',
  'ACCESS_REVIEW_COMPLETED',
  'ACCESS_FINDING_RESOLVED',
  'TAKEDOWN_REPORT_CREATED',
] as const;
export type ComplianceEventAction = (typeof COMPLIANCE_EVENT_ACTIONS)[number];

export interface ComplianceEventAuditInput {
  readonly action: ComplianceEventAction;
  /** 감사 체인의 record_id. 대상 행의 UUID */
  readonly recordId: string;
  readonly actorId: string;
  readonly role: string;
  readonly atMs: number;
  /** 대상 ID·상태·까닭 같은 비식별 세부. 개인정보 원문·대상자 식별값을 싣지 않는다 */
  readonly detail?: Readonly<Record<string, string | number | boolean | null>>;
}

/** 통보 열람·등록·차단·철회를 불변 감사 기록에 남긴다(control-tower §9, ASVS 8.3.1) */
export interface ComplianceAudit {
  record(input: ComplianceAuditInput): Promise<void>;
  /** 자료 요청·사고·접속기록 점검·문서의 열람·쓰기를 같은 불변 체인에 남긴다 */
  event?(input: ComplianceEventAuditInput): Promise<void>;
}

/** commander의 재인증(act AUTHORITY_DATA, 패스키 포함). identity 재인증 토큰 확인기와 같은 모양이다 */
export interface ComplianceReauth {
  verify(token: string | undefined, o: { readonly sessionId: string; readonly act: 'AUTHORITY_DATA' }): Promise<{ readonly accountId: string; readonly factors: readonly string[] }>;
}

/** 법정 원본·제출 파일의 바이트 저장소. DB에는 메타데이터만 둔다 */
export interface ComplianceDocumentBlobs {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | undefined>;
}

/** 보존 끝에 원본을 지운다. 앞선 판까지 모두 지우고, 이미 없으면 성공이다 */
export interface ComplianceDocumentDisposer {
  dispose(key: string): Promise<void>;
}

/** 관제 경보 기록(ops_alert). 같은 eventKey·kind는 한 건이다 */
export interface ComplianceAlerts {
  handle(i: { readonly eventKey: string; readonly kind: string; readonly severity: 'SEV1' | 'SEV2' | 'SEV3'; readonly source: string; readonly reason: string; readonly detail?: Record<string, unknown> }): Promise<unknown>;
  resolve(i: { readonly eventKey: string; readonly kind: string; readonly reason: string }): Promise<unknown>;
}

/** 악성 코드 검사기. 저장소에 있는 파일의 검사 결과를 묻는다(바이트를 넘기지 않는다). 엔진이 붙기 전의 기본값은 CLEAN으로 적지 않고 PENDING으로 남긴다 */
export interface ComplianceDocumentScanner {
  scan(input: { readonly key: string }): Promise<ComplianceScanStatus>;
}

/** 추출 요청 때 항목별로 뽑힐 행 수를 센다. 셈 원천이 없으면 undefined(값을 지어내지 않는다) */
export interface AuthorityDataCounter {
  countRows(input: {
    readonly request: DataRequestRecord;
    readonly dataItems: readonly DataItemKind[];
    readonly periodFromMs?: number;
    readonly periodToMs?: number;
  }): Promise<Readonly<Record<string, number>> | undefined>;
}

/** 승인된 범위의 행만 뽑아 제출 파일을 만든다(P7). 원천이 없으면 undefined(APPROVED에 남는다) */
export interface AuthorityExtractor {
  extract(input: {
    readonly request: DataRequestRecord;
    readonly dataItems: readonly DataItemKind[];
    readonly periodFromMs?: number;
    readonly periodToMs?: number;
  }): Promise<{ readonly bytes: Uint8Array; readonly mediaType: ComplianceDocumentMediaType } | undefined>;
  /** 요청서 대상자를 계정 ID(소문자)로 잇는다. 증거 묶음 제출이 대상 계정을 좁힐 때 쓴다. 원천이 없으면 던진다 */
  accountsOf?(request: DataRequestRecord): Promise<readonly string[]>;
}

export class ComplianceCoreUnavailable extends Error {
  constructor(readonly why: string) {
    super(`core-svc 통보 경로에 닿지 못했습니다: ${why}`);
    this.name = 'ComplianceCoreUnavailable';
  }
}

export type { AccessFindingRecord, AccessReviewRecord } from './access-review.js';
export type { ComplianceDocumentKind, ComplianceDocumentMediaType, ComplianceDocumentOwnerKind, ComplianceDocumentRecord, ComplianceScanStatus } from './compliance-document.js';
export type { DataItemKind, DataRequestDecision, DataRequestDecisionRecord, DataRequestExtraction, DataRequestKind, DataRequestRecord, DataRequestStatus, ProvisionLedgerRecord } from './data-request.js';
export type { IncidentDuty, IncidentFilingRecord, IncidentRecord, IncidentStatus } from './incident.js';
