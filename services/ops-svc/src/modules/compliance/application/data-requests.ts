// 법정 자료 요청 유스케이스(F-07-11, FR-034, POL-025, control-tower §9 P1~P8).
// 등록·추출 요청·승인·거부·제출의 상태 전이를 도메인 규칙으로 지키고, 잘못된 전이는 409로 닫는다.
// 추출·제출은 요청자가 아닌 commander가 재인증(act AUTHORITY_DATA, 패스키 포함)한 뒤에만 한다.
// 뽑기가 실패해 APPROVED에 남은 건은 정비 작업이 retryExtractions로 같은 승인으로 다시 뽑는다(P7, F-03-8-ops-retry 감독 결정 R-1~R-3).
// 파드 여럿이 함께 돌아도 판 번호를 먼저 올린(선점한) 파드만 원천을 부른다.
import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';
import { ProblemError, uuidv7, type Clock } from '@peaket/platform';
import { accessLogRetainUntil, type AdminDataAccessRow, type AdminDataAccessStore } from '../../audit/index.js';
import { AuthorityExtractionFailed, DATA_REQUEST_EXTRACT_CLAIM_MS, DATA_REQUEST_RETRY_BATCH, effectivePeriod } from '../domain/authority-extract.js';
import { extensionOfMediaType, objectKeyOf, type ComplianceDocumentMediaType } from '../domain/compliance-document.js';
import {
  approvalExpiresAtOf,
  checklistFailures,
  cleanDataRequestText,
  cleanSubject,
  DATA_REQUEST_REJECTION_OUTCOMES,
  extractionOutsideScope,
  isDataRequestFullView,
  legalBasisFailures,
  retainUntilOf,
  type DataItemKind,
  type DataRequestChecklist,
  type DataRequestDecisionRecord,
  type DataRequestEmergencyInput,
  type DataRequestExtraction,
  type DataRequestKind,
  type DataRequestRecord,
  type DataRequestRequester,
  awaitsEvidenceBundle,
  EVIDENCE_DATA_ITEMS,
  type DataRequestFileSource,
  type DataRequestStatus,
  type DataRequestSubject,
  type ProvisionLedgerRecord,
} from '../domain/data-request.js';
import type {
  AuthorityDataCounter,
  AuthorityExtractor,
  ComplianceAudit,
  ComplianceDocumentBlobs,
  ComplianceRecordsStore,
  ComplianceReauth,
  DataRequestExtractResult,
  DataRequestExtractSignals,
} from '../domain/ports.js';
import { dataRequestFullView, dataRequestSummaryView, isoOf } from './compliance-views.js';

export interface ComplianceOperatorActor {
  readonly accountId: string;
  readonly sessionId: string;
  readonly role: string;
}

export interface DataRequestCreateInput {
  readonly requester: DataRequestRequester;
  readonly agencyName: string;
  readonly kind: DataRequestKind;
  readonly receivedAt: string;
  readonly dueAt: string;
  readonly legalBasis: string;
  readonly purpose: string;
  readonly subjects: readonly DataRequestSubject[];
  readonly dataItems: readonly DataItemKind[];
  readonly periodFrom?: string;
  readonly periodTo?: string;
  readonly checklist: DataRequestChecklist;
  readonly emergency?: DataRequestEmergencyInput;
  readonly note?: string;
}

export interface DataRequestExtractionInput {
  readonly dataItems: readonly DataItemKind[];
  readonly periodFrom?: string;
  readonly periodTo?: string;
  readonly reason: string;
}

export interface DataRequestRejectionInput {
  readonly outcome: (typeof DATA_REQUEST_REJECTION_OUTCOMES)[number];
  readonly reason: string;
}

export interface DataRequestSubmissionInput {
  readonly submittedAt: string;
  readonly recipient: string;
  readonly channel: string;
  readonly fileSha256: string;
}

export interface DataRequestsDeps {
  readonly records: ComplianceRecordsStore;
  readonly audit: ComplianceAudit;
  readonly clock: Clock;
  readonly reauth: ComplianceReauth;
  readonly dataCounter: AuthorityDataCounter;
  readonly extractor: AuthorityExtractor;
  readonly blobs: ComplianceDocumentBlobs;
  /** 뽑기 결과 신호(ops_data_request_extract_total). 없으면 세지 않는다 */
  readonly extractSignals?: DataRequestExtractSignals;
  /** 관리 계정 개인정보 열람 기록(대상자 식별값이 든 상세 열람). 앱 조립이 넘긴다. 없으면(앱 조립 밖 시험) 기록하지 않는다 */
  readonly dataAccess?: AdminDataAccessStore;
  /** 전기통신사업자 지위를 확인해 긴급 통신사실확인 요청을 열었는가(PEAKET_EMERGENCY_CDR). 없으면 닫힘(ADR-0549) */
  readonly emergencyOpen?: boolean;
}

/** 다시 뽑기 한 바퀴의 결과. picked는 선점에 이긴 건 수이고, 그 가운데 EXTRACTED가 된 것과 APPROVED에 남은 것으로 나뉜다 */
export interface DataRequestRetryOutcome {
  readonly picked: number;
  readonly extracted: number;
  readonly failed: number;
}

const notFound = (): ProblemError => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
const invalidKey = (): ProblemError => new ProblemError({ type: 'idempotency-key-invalid', status: 400, title: '멱등 키(Idempotency-Key)가 없거나 형식이 맞지 않습니다' });
const reusedKey = (): ProblemError => new ProblemError({ type: 'idempotency-key-reused', status: 422, title: '같은 멱등 키를 다른 요청에 썼습니다' });
const invalidBody = (detail: string): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다', detail });
const stateConflict = (detail: string): ProblemError => new ProblemError({ type: 'data-request-state-conflict', status: 409, title: '지금 자료 요청 상태에서는 할 수 없습니다', detail });
const checklistFailed = (detail: string): ProblemError => new ProblemError({ type: 'data-request-checklist-failed', status: 422, title: '법적 요건 점검표를 통과하지 못했습니다', detail });
const scopeInvalid = (detail: string): ProblemError => new ProblemError({ type: 'data-request-scope-invalid', status: 422, title: '추출 범위가 요청서 밖입니다', detail });
const selfApproval = (): ProblemError => new ProblemError({ type: 'data-request-self-approval', status: 403, title: '요청자 본인은 승인하거나 거부할 수 없습니다' });
const submissionMismatch = (): ProblemError => new ProblemError({ type: 'data-request-submission-mismatch', status: 422, title: '제출 파일의 SHA-256이 승인 때 만든 파일과 다릅니다' });
const accessLogUnavailable = (): ProblemError => new ProblemError({ type: 'compliance-audit-unavailable', status: 503, title: '통보 감사 기록을 남기지 못했습니다', detail: '접속기록을 남기지 못해 대상자 식별값을 주지 않습니다', retryAfterSeconds: 5 });
const reauthRequired = (): ProblemError => new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });

const hashOf = (value: unknown): string => createHash('sha256').update(canonicalize(value) ?? '', 'utf8').digest('hex');
const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const hexBytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, 'hex'));

const emit = async (audit: ComplianceAudit, input: Parameters<NonNullable<ComplianceAudit['event']>>[0]): Promise<void> => {
  if (audit.event) await audit.event(input);
};

/** 증거 묶음 제출에 쓸 요청의 판정. NOT_APPROVED의 status는 지금 상태다 */
export type EvidenceScopeAnswer =
  | { readonly kind: 'NOT_FOUND' }
  | { readonly kind: 'NOT_APPROVED'; readonly status: DataRequestStatus }
  | {
      readonly kind: 'OK';
      readonly request: DataRequestRecord;
      readonly dataItems: readonly DataItemKind[];
      /** [시작, 끝). 없는 쪽은 열려 있다 */
      readonly period: { readonly fromMs?: number; readonly toMs?: number };
      readonly accountIds: readonly string[];
    };

/** 등록 답. 멱등 재생도 같은 꼴이다 */
const receivedAnswer = (r: Pick<DataRequestRecord, 'requestId' | 'retainUntilMs'>): { requestId: string; status: 'RECEIVED'; retainUntil?: string } => ({
  requestId: r.requestId,
  status: 'RECEIVED',
  ...(r.retainUntilMs !== undefined ? { retainUntil: isoOf(r.retainUntilMs) } : {}),
});

/** 등록 입력을 다듬어 새 기록으로 만든다. 기간이 거꾸로면 422, 다듬은 뒤 빈 칸이 있으면 400이다 */
function newDataRequestOf(
  input: DataRequestCreateInput,
  meta: { readonly requestedBy: string; readonly idempotencyKey: string; readonly requestHash: string; readonly nowMs: number; readonly clock: Clock },
): DataRequestRecord {
  const receivedAtMs = Date.parse(input.receivedAt);
  const dueAtMs = Date.parse(input.dueAt);
  if (input.periodFrom && input.periodTo && Date.parse(input.periodFrom) > Date.parse(input.periodTo)) throw scopeInvalid('대상 기간의 시작이 끝보다 늦습니다');
  const subjects = input.subjects.map(cleanSubject);
  if (subjects.some((s) => s.value.length === 0)) throw invalidBody('대상자 식별값이 비었습니다');
  const agencyName = cleanDataRequestText(input.agencyName);
  const legalBasis = cleanDataRequestText(input.legalBasis);
  const purpose = cleanDataRequestText(input.purpose);
  if (!agencyName || !legalBasis || !purpose) throw invalidBody('기관 이름·법적 근거·요청 목적은 비울 수 없습니다');
  const retain = retainUntilOf(input.kind, receivedAtMs);
  return {
    requestId: uuidv7(meta.clock),
    requestedBy: meta.requestedBy,
    idempotencyKey: meta.idempotencyKey,
    requestHash: meta.requestHash,
    requester: input.requester,
    agencyName,
    kind: input.kind,
    receivedAtMs,
    dueAtMs,
    legalBasis,
    purpose,
    subjects,
    dataItems: [...input.dataItems],
    ...(input.periodFrom ? { periodFromMs: Date.parse(input.periodFrom) } : {}),
    ...(input.periodTo ? { periodToMs: Date.parse(input.periodTo) } : {}),
    checklist: { ...input.checklist },
    ...(input.emergency ? { emergency: { ...input.emergency } } : {}),
    note: cleanDataRequestText(input.note ?? ''),
    status: 'RECEIVED',
    ...(retain !== undefined ? { retainUntilMs: retain } : {}),
    version: 1,
    createdAtMs: meta.nowMs,
    updatedAtMs: meta.nowMs,
  };
}

export class DataRequests {
  constructor(private readonly d: DataRequestsDeps) {}

  /** 법적 요건 점검표를 통과하지 못하면 거절을 감사에 남기고 422를 던진다 */
  async #assertChecklistPassed(input: DataRequestCreateInput, actor: ComplianceOperatorActor): Promise<void> {
    const failures = [
      ...checklistFailures(input.checklist, input.kind, input.requester, { ...(input.emergency ? { emergency: input.emergency } : {}), emergencyOpen: this.d.emergencyOpen === true }),
      ...legalBasisFailures(input.legalBasis),
    ];
    if (failures.length > 0) {
      await emit(this.d.audit, {
        action: 'DATA_REQUEST_REFUSED',
        recordId: uuidv7(this.d.clock),
        actorId: actor.accountId,
        role: actor.role,
        atMs: this.d.clock.now(),
        detail: { kind: input.kind, requester: input.requester, failures: failures.join(',') },
      });
      throw checklistFailed(`통과하지 못한 점검: ${failures.join(', ')}`);
    }
  }

  async create(input: DataRequestCreateInput, actor: ComplianceOperatorActor, rawKey: string | undefined): Promise<{ requestId: string; status: 'RECEIVED'; retainUntil?: string }> {
    if (!rawKey) throw invalidKey();
    const requestHash = hashOf(input);
    const existing = await this.d.records.findDataRequestByIdempotency(actor.accountId, rawKey);
    if (existing) {
      if (existing.requestHash !== requestHash) throw reusedKey();
      return receivedAnswer(existing);
    }

    await this.#assertChecklistPassed(input, actor);

    const now = this.d.clock.now();
    const request = newDataRequestOf(input, { requestedBy: actor.accountId, idempotencyKey: rawKey, requestHash, nowMs: now, clock: this.d.clock });
    try {
      await this.d.records.insertDataRequest(request);
    } catch (e) {
      // 같은 계정·같은 키의 첫 요청이 커밋 전에 겹치면 유일 인덱스가 막는다. 다시 읽어 같은 요청이면 그 결과를 준다
      const again = await this.d.records.findDataRequestByIdempotency(actor.accountId, rawKey);
      if (again && again.requestHash === requestHash) return receivedAnswer(again);
      throw e;
    }
    await emit(this.d.audit, {
      action: 'DATA_REQUEST_CREATED',
      recordId: request.requestId,
      actorId: actor.accountId,
      role: actor.role,
      atMs: now,
      detail: { kind: request.kind, requester: request.requester, dueAt: isoOf(request.dueAtMs), ...(request.emergency ? { emergency: request.emergency.basis } : {}) },
    });
    return receivedAnswer(request);
  }

  async list(q: { statuses?: readonly DataRequestStatus[]; sort: 'DUE_ASC' | 'LATEST'; cursor?: string; limit: number }, role: string): Promise<{ items: unknown[]; nextCursor: string | null }> {
    const page = await this.d.records.listDataRequests(q);
    const now = this.d.clock.now();
    if (!isDataRequestFullView(role)) return { items: page.items.map((r) => dataRequestSummaryView(r, now)), nextCursor: page.nextCursor };
    const ids = page.items.map((r) => r.requestId);
    const [documents, decisions, ledgers] = await Promise.all([
      this.d.records.documentsOfOwners('DATA_REQUEST', ids),
      this.d.records.decisionsOfRequests(ids),
      this.d.records.findProvisionLedgers(ids),
    ]);
    return {
      // 목록에는 대상자를 싣지 않는다. 대상자는 접속기록을 남기는 상세에서만 준다(control-tower §9 '목록·상세 조회', 소유자 결정 2026-12-25).
      // 메모에도 대상자를 적었을 수 있고, 점검표는 승인하는 상세에서만 쓴다
      items: page.items.map((r) => {
        const { subjects: _subjects, note: _note, checklist: _checklist, ...item } = dataRequestFullView(r, {
          nowMs: now,
          documents: documents.filter((d) => d.ownerId === r.requestId),
          decisions: decisions.filter((d) => d.requestId === r.requestId),
          ...(ledgers.find((l) => l.requestId === r.requestId) ? { ledger: ledgers.find((l) => l.requestId === r.requestId)! } : {}),
        });
        return item;
      }),
      nextCursor: page.nextCursor,
    };
  }

  /** operator·commander가 여는 상세에는 대상자 식별값이 든다. 접속기록(admin_data_access)을 남긴 뒤에만 준다(control-tower §9 '목록·상세 조회', C-T62 ⑥) */
  async detail(requestId: string, actor: ComplianceOperatorActor, o: { readonly sourceIp: string }): Promise<unknown> {
    let request = await this.d.records.findDataRequest(requestId);
    if (!request) throw notFound();
    request = await this.#expireIfDue(request);
    if (isDataRequestFullView(actor.role)) await this.#recordView(request, actor, o.sourceIp);
    await emit(this.d.audit, {
      action: 'DATA_REQUEST_VIEWED',
      recordId: request.requestId,
      actorId: actor.accountId,
      role: actor.role,
      atMs: this.d.clock.now(),
      detail: { view: isDataRequestFullView(actor.role) ? 'FULL' : 'SUMMARY' },
    });
    return this.#view(request, actor);
  }

  /** 상세 한 번 열람 = admin_data_access 행 하나(VIEW_UNMASKED·DATA_REQUEST). filter에는 요청 ID만 두고 대상자 값은 넣지 않는다 */
  async #recordView(request: DataRequestRecord, actor: ComplianceOperatorActor, sourceIp: string): Promise<void> {
    if (!this.d.dataAccess) return;
    if (sourceIp.trim() === '') throw accessLogUnavailable();
    const now = this.d.clock.now();
    const row: AdminDataAccessRow = {
      id: uuidv7(this.d.clock),
      adminAccountId: actor.accountId,
      actorRole: actor.role,
      promoterId: null,
      action: 'VIEW_UNMASKED',
      targetKind: 'DATA_REQUEST',
      eventId: null,
      filter: { requestId: request.requestId },
      occurredAtMs: now,
      reason: null,
      targetCount: request.subjects.length,
      format: null,
      sourceIp,
      sourceService: 'ops-svc',
      recordedAtMs: now,
      retainUntilMs: accessLogRetainUntil(now),
    };
    let result: Awaited<ReturnType<AdminDataAccessStore['record']>>;
    try {
      result = await this.d.dataAccess.record(row);
    } catch {
      throw accessLogUnavailable();
    }
    if (result === 'conflict') throw accessLogUnavailable();
  }

  async requestExtraction(requestId: string, input: DataRequestExtractionInput, actor: ComplianceOperatorActor, reauthToken: string | undefined): Promise<unknown> {
    await this.#verifyReauth(actor, reauthToken);
    let request = await this.d.records.findDataRequest(requestId);
    if (!request) throw notFound();
    request = await this.#expireIfDue(request);
    this.#assertEmergencyOpen(request);
    if (request.status !== 'RECEIVED') throw stateConflict(`RECEIVED만 추출을 요청할 수 있습니다(지금 ${request.status})`);

    const periodFromMs = input.periodFrom ? Date.parse(input.periodFrom) : undefined;
    const periodToMs = input.periodTo ? Date.parse(input.periodTo) : undefined;
    const outside = extractionOutsideScope(request, { dataItems: input.dataItems, ...(periodFromMs !== undefined ? { periodFromMs } : {}), ...(periodToMs !== undefined ? { periodToMs } : {}) });
    if (outside) throw scopeInvalid(outside);
    const reason = cleanDataRequestText(input.reason);
    if (!reason) throw invalidBody('추출 사유는 비울 수 없습니다');

    let rowCounts: Readonly<Record<string, number>> | undefined;
    try {
      rowCounts = await this.d.dataCounter.countRows({ request, dataItems: input.dataItems, ...(periodFromMs !== undefined ? { periodFromMs } : {}), ...(periodToMs !== undefined ? { periodToMs } : {}) });
    } catch {
      rowCounts = undefined;
    }
    const now = this.d.clock.now();
    const extraction: DataRequestExtraction = {
      dataItems: [...input.dataItems],
      ...(periodFromMs !== undefined ? { periodFromMs } : {}),
      ...(periodToMs !== undefined ? { periodToMs } : {}),
      ...(rowCounts ? { rowCounts } : {}),
      reason,
      requestedAtMs: now,
      requestedBy: actor.accountId,
      requesterRole: actor.role === 'commander' ? 'commander' : 'operator',
      approvalExpiresAtMs: approvalExpiresAtOf(now, request.dueAtMs),
    };
    const next: DataRequestRecord = { ...request, status: 'PENDING_APPROVAL', extraction, version: request.version + 1, updatedAtMs: now };
    if (!(await this.d.records.saveDataRequest(next, request.version))) throw stateConflict('다른 요청이 먼저 처리했습니다');
    await emit(this.d.audit, {
      action: 'DATA_REQUEST_EXTRACTION_REQUESTED',
      recordId: next.requestId,
      actorId: actor.accountId,
      role: actor.role,
      atMs: now,
      detail: { items: input.dataItems.join(','), approvalExpiresAt: isoOf(extraction.approvalExpiresAtMs) },
    });
    return this.#view(next, actor);
  }

  /** 승인한다. 증거 묶음을 기다리는 건은 EXTRACTION으로 다시 승인해 자동 추출로 바꿀 수 있다(묶음을 만들 수 없을 때, ADR-0620) */
  async approve(requestId: string, actor: ComplianceOperatorActor, reauthToken: string | undefined, fileSource: DataRequestFileSource = 'EXTRACTION'): Promise<unknown> {
    await this.#verifyReauth(actor, reauthToken);
    let request = await this.d.records.findDataRequest(requestId);
    if (!request) throw notFound();
    request = await this.#expireIfDue(request);
    const switching = awaitsEvidenceBundle(request) && fileSource === 'EXTRACTION';
    if ((request.status !== 'PENDING_APPROVAL' && !switching) || !request.extraction) throw stateConflict(`승인 대기(PENDING_APPROVAL)만 승인할 수 있습니다(지금 ${request.status})`);
    this.#assertEmergencyOpen(request);
    if (request.extraction.requestedBy === actor.accountId) throw selfApproval();
    // 일부 항목이 빠진 파일을 붙이면 요청이 끝난 것이 되어 나머지를 낼 수 없다
    if (fileSource === 'EVIDENCE_BUNDLE' && request.extraction.dataItems.some((i) => !EVIDENCE_DATA_ITEMS.has(i))) throw scopeInvalid('구매자 정보나 통신이용자정보가 든 요청은 증거 묶음으로 낼 수 없습니다');

    const now = this.d.clock.now();
    const decision: DataRequestDecisionRecord = {
      decisionId: uuidv7(this.d.clock),
      requestId,
      requesterId: request.extraction.requestedBy,
      deciderId: actor.accountId,
      decision: 'APPROVED',
      decidedAtMs: now,
    };
    const approved: DataRequestRecord = { ...request, status: 'APPROVED', extraction: { ...request.extraction, fileSource }, version: request.version + 1, updatedAtMs: now };
    if (!(await this.d.records.decideDataRequest(approved, decision, request.version))) throw stateConflict('다른 요청이 먼저 처리했습니다');
    await emit(this.d.audit, { action: 'DATA_REQUEST_APPROVED', recordId: requestId, actorId: actor.accountId, role: actor.role, atMs: now, detail: { fileSource } });

    const extracted = fileSource === 'EVIDENCE_BUNDLE' ? undefined : await this.#extract(approved, now);
    return this.#view(extracted ?? approved, actor);
  }

  async reject(requestId: string, input: DataRequestRejectionInput, actor: ComplianceOperatorActor): Promise<unknown> {
    let request = await this.d.records.findDataRequest(requestId);
    if (!request) throw notFound();
    request = await this.#expireIfDue(request);
    if (request.status !== 'PENDING_APPROVAL' || !request.extraction) throw stateConflict(`승인 대기(PENDING_APPROVAL)만 거부할 수 있습니다(지금 ${request.status})`);
    if (request.extraction.requestedBy === actor.accountId) throw selfApproval();

    const reason = cleanDataRequestText(input.reason);
    if (!reason) throw invalidBody('거부 사유는 비울 수 없습니다');
    const now = this.d.clock.now();
    const next: DataRequestRecord = {
      ...request,
      status: input.outcome === 'DECLINE' ? 'REFUSED' : 'RECEIVED',
      ...(input.outcome === 'DECLINE' ? { refusalReason: reason } : {}),
      extraction: undefined,
      version: request.version + 1,
      updatedAtMs: now,
    };
    const decision: DataRequestDecisionRecord = {
      decisionId: uuidv7(this.d.clock),
      requestId,
      requesterId: request.extraction.requestedBy,
      deciderId: actor.accountId,
      decision: input.outcome === 'DECLINE' ? 'REJECTED_DECLINE' : 'REJECTED_REVISE',
      reason,
      decidedAtMs: now,
    };
    if (!(await this.d.records.decideDataRequest(next, decision, request.version))) throw stateConflict('다른 요청이 먼저 처리했습니다');
    await emit(this.d.audit, { action: 'DATA_REQUEST_REJECTED', recordId: requestId, actorId: actor.accountId, role: actor.role, atMs: now, detail: { outcome: input.outcome } });
    return this.#view(next, actor);
  }

  async submit(requestId: string, input: DataRequestSubmissionInput, actor: ComplianceOperatorActor): Promise<unknown> {
    const request = await this.d.records.findDataRequest(requestId);
    if (!request) throw notFound();
    this.#assertEmergencyOpen(request);
    if (request.status !== 'EXTRACTED') throw stateConflict(`EXTRACTED만 제출을 기록할 수 있습니다(지금 ${request.status})`);
    if (!request.submissionSha256) throw stateConflict('승인 뒤 만든 제출 파일이 없습니다');
    if (!/^[0-9a-f]{64}$/.test(input.fileSha256) || !Buffer.from(request.submissionSha256).equals(Buffer.from(hexBytes(input.fileSha256)))) throw submissionMismatch();
    const recipient = cleanDataRequestText(input.recipient);
    const channel = cleanDataRequestText(input.channel);
    if (!recipient || !channel) throw invalidBody('받는 기관과 낸 방법은 비울 수 없습니다');
    const submittedAtMs = Date.parse(input.submittedAt);
    const now = this.d.clock.now();
    const retain = retainUntilOf(request.kind, submittedAtMs);
    const next: DataRequestRecord = {
      ...request,
      status: 'SUBMITTED',
      submittedAtMs,
      ...(retain !== undefined ? { retainUntilMs: retain } : {}),
      version: request.version + 1,
      updatedAtMs: now,
    };
    const ledger: ProvisionLedgerRecord = {
      ledgerId: uuidv7(this.d.clock),
      requestId,
      submittedAtMs,
      recipient,
      channel,
      fileSha256: request.submissionSha256,
      ...(retain !== undefined ? { retainUntilMs: retain } : {}),
      createdAtMs: now,
    };
    if (!(await this.d.records.submitDataRequest(next, ledger, request.version))) throw stateConflict('다른 요청이 먼저 처리했습니다');
    await emit(this.d.audit, {
      action: 'DATA_REQUEST_SUBMITTED',
      recordId: requestId,
      actorId: actor.accountId,
      role: actor.role,
      atMs: now,
      detail: { recipient, submittedAt: isoOf(submittedAtMs) },
    });
    return this.#view(next, actor);
  }

  /** 긴급 요청으로 낸 자료의 허가서가 오지 않아 기관에 폐기를 요구한 사실을 적는다(ADR-0549 결정 4). 허가서 원본(COURT_WARRANT)을 올린 건에는 쓰지 않는다 */
  async demandDisposal(requestId: string, input: { readonly demandedAt: string; readonly note: string }, actor: ComplianceOperatorActor): Promise<unknown> {
    const request = await this.d.records.findDataRequest(requestId);
    if (!request) throw notFound();
    if (!request.emergency || request.status !== 'SUBMITTED') throw stateConflict('허가서 없이 낸 긴급 요청(SUBMITTED)에만 폐기 요구를 적을 수 있습니다');
    if (request.emergency.disposalDemandedAtMs !== undefined) throw stateConflict('이미 폐기를 요구했습니다');
    if ((await this.d.records.documentsOfOwners('DATA_REQUEST', [requestId])).some((d) => d.kind === 'COURT_WARRANT')) throw stateConflict('법원 허가서가 이미 올라와 있습니다');
    const note = cleanDataRequestText(input.note);
    if (!note) throw invalidBody('폐기를 요구한 내용은 비울 수 없습니다');
    const now = this.d.clock.now();
    const next: DataRequestRecord = { ...request, emergency: { ...request.emergency, disposalDemandedAtMs: Date.parse(input.demandedAt), disposalNote: note }, version: request.version + 1, updatedAtMs: now };
    if (!(await this.d.records.saveDataRequest(next, request.version))) throw stateConflict('다른 요청이 먼저 처리했습니다');
    await emit(this.d.audit, { action: 'DATA_REQUEST_DISPOSAL_DEMANDED', recordId: requestId, actorId: actor.accountId, role: actor.role, atMs: now, detail: { demandedAt: input.demandedAt } });
    return this.#view(next, actor);
  }

  /**
   * 뽑지 못해 APPROVED에 남은 건을 제출 기한 이른 차례로 limit건까지 읽어, 선점 창이 지난 건만 선점한 뒤 같은 승인으로 다시 뽑는다(P7).
   * 늘 실패하는 건도 다음 바퀴에 다시 집는다(상태 전이 없음, 앞쪽 계획 ★O-10). 한 건의 실패는 다음 건을 막지 않는다.
   */
  async retryExtractions(o: { limit?: number } = {}): Promise<DataRequestRetryOutcome> {
    const page = await this.d.records.listDataRequests({ statuses: ['APPROVED'], sort: 'DUE_ASC', limit: o.limit ?? DATA_REQUEST_RETRY_BATCH, excludeAwaitingBundle: true });
    let picked = 0;
    let extracted = 0;
    for (const request of page.items) {
      // 설정을 닫은 뒤에는 승인된 긴급 요청도 다시 뽑지 않는다(ADR-0549)
      if (request.emergency && this.d.emergencyOpen !== true) continue;
      const claimed = await this.#claim(request);
      if (!claimed) continue;
      picked += 1;
      if (await this.#extract(claimed, claimed.updatedAtMs)) extracted += 1;
    }
    return { picked, extracted, failed: picked - extracted };
  }

  /**
   * 선점: 선점 창 안이면(승인 요청 안 바로 뽑기나 다른 파드가 뽑는 중) 건너뛰고, 아니면 같은 내용에 판 +1·updatedAt = 지금으로 저장해 본다.
   * 판이 다르면 다른 파드가 먼저 잡은 것이다. 상태가 바뀌지 않으므로 감사 사건을 남기지 않는다
   */
  async #claim(request: DataRequestRecord): Promise<DataRequestRecord | undefined> {
    const now = this.d.clock.now();
    if (request.status !== 'APPROVED' || awaitsEvidenceBundle(request) || now - request.updatedAtMs < DATA_REQUEST_EXTRACT_CLAIM_MS) return undefined;
    const claimed: DataRequestRecord = { ...request, version: request.version + 1, updatedAtMs: now };
    return (await this.d.records.saveDataRequest(claimed, request.version)) ? claimed : undefined;
  }

  /** 긴급 요청은 접수·추출·승인·제출의 단계마다 설정이 열려 있는지 다시 본다(ADR-0549). 폐기 요구는 닫은 뒤에도 적을 수 있다 */
  #assertEmergencyOpen(request: DataRequestRecord): void {
    if (request.emergency && this.d.emergencyOpen !== true) throw stateConflict('긴급 요청이 닫혀 있습니다(전기통신사업자 지위 확인 전)');
  }

  async #verifyReauth(actor: ComplianceOperatorActor, token: string | undefined): Promise<void> {
    let verified: { accountId: string; factors: readonly string[] };
    try {
      verified = await this.d.reauth.verify(token, { sessionId: actor.sessionId, act: 'AUTHORITY_DATA' });
    } catch (e) {
      if (e instanceof ProblemError) throw e;
      throw reauthRequired();
    }
    if (verified.accountId !== actor.accountId || !verified.factors.includes('passkey')) throw reauthRequired();
  }

  /** 승인 대기가 만료됐으면 RECEIVED로 되돌리고 만료 결정을 남긴다(P5, 행위자 SYSTEM) */
  async #expireIfDue(request: DataRequestRecord): Promise<DataRequestRecord> {
    if (request.status !== 'PENDING_APPROVAL' || !request.extraction) return request;
    const now = this.d.clock.now();
    if (now < request.extraction.approvalExpiresAtMs) return request;
    const next: DataRequestRecord = { ...request, status: 'RECEIVED', extraction: undefined, version: request.version + 1, updatedAtMs: now };
    const decision: DataRequestDecisionRecord = {
      decisionId: uuidv7(this.d.clock),
      requestId: request.requestId,
      requesterId: request.extraction.requestedBy,
      decision: 'EXPIRED',
      reason: '승인 대기 만료',
      decidedAtMs: now,
    };
    if (!(await this.d.records.decideDataRequest(next, decision, request.version))) return (await this.d.records.findDataRequest(request.requestId)) ?? request;
    await emit(this.d.audit, { action: 'DATA_REQUEST_EXPIRED', recordId: request.requestId, actorId: 'SYSTEM', role: 'system', atMs: now });
    return next;
  }

  /**
   * 승인된 범위를 뽑아 제출 파일과 SHA-256을 만든다(P7). 원천이 없거나 실패하면 APPROVED에 그대로 둔다.
   * 결과 신호는 한 번: 원천 실패는 그 결과 값(배선 없음 포함 source-error), 파일 저장소·문서 기록(판 비교 포함) 실패는 storage-error
   */
  async #extract(approved: DataRequestRecord, now: number): Promise<DataRequestRecord | undefined> {
    const x = approved.extraction;
    if (!x) return undefined;
    let result: { bytes: Uint8Array; mediaType: ComplianceDocumentMediaType } | undefined;
    try {
      result = await this.d.extractor.extract({
        request: approved,
        dataItems: x.dataItems,
        ...(x.periodFromMs !== undefined ? { periodFromMs: x.periodFromMs } : {}),
        ...(x.periodToMs !== undefined ? { periodToMs: x.periodToMs } : {}),
      });
    } catch (e) {
      return this.#extractFailed(e instanceof AuthorityExtractionFailed ? e.result : 'source-error');
    }
    if (!result) return this.#extractFailed('source-error');
    return (await this.#attach(approved, result, now))?.request;
  }

  /** 제출 파일을 저장하고 요청을 EXTRACTED로 옮긴다. 저장이나 판 비교가 실패하면 APPROVED에 남는다 */
  async #attach(
    approved: DataRequestRecord,
    result: { readonly bytes: Uint8Array; readonly mediaType: ComplianceDocumentMediaType },
    now: number,
  ): Promise<{ request: DataRequestRecord; documentId: string } | undefined> {
    const documentId = uuidv7(this.d.clock);
    const key = objectKeyOf('DATA_REQUEST', approved.requestId, documentId);
    try {
      await this.d.blobs.put(key, result.bytes);
    } catch {
      return this.#extractFailed('storage-error');
    }
    const sha = sha256Of(result.bytes);
    const next: DataRequestRecord = { ...approved, status: 'EXTRACTED', submissionSha256: hexBytes(sha), version: approved.version + 1, updatedAtMs: now };
    const document = {
      documentId,
      ownerKind: 'DATA_REQUEST' as const,
      ownerId: approved.requestId,
      kind: 'SUBMISSION_FILE' as const,
      mediaType: result.mediaType,
      sizeBytes: result.bytes.byteLength,
      sha256: sha,
      scanStatus: 'CLEAN' as const,
      originalName: `submission-${approved.requestId}.${extensionOfMediaType(result.mediaType)}`,
      objectKey: key,
      uploadedBy: 'SYSTEM',
      uploadedAtMs: now,
    };
    let saved: boolean;
    try {
      saved = await this.d.records.extractDataRequest(next, document, approved.version);
    } catch {
      saved = false;
    }
    if (!saved) return this.#extractFailed('storage-error');
    this.d.extractSignals?.extracted('ok');
    await emit(this.d.audit, { action: 'DATA_REQUEST_EXTRACTED', recordId: approved.requestId, actorId: 'SYSTEM', role: 'system', atMs: now, detail: { documentId, sha256: sha } });
    return { request: next, documentId };
  }

  /** 증거 묶음을 제출 파일로 낼 수 있는 승인된 요청인지 보고, 승인 범위와 대상 계정을 준다(forensic-replay §6.7.7, ADR-0619). 원천이 실패하면 던진다 */
  async evidenceScope(requestId: string): Promise<EvidenceScopeAnswer> {
    const request = await this.d.records.findDataRequest(requestId);
    if (!request) return { kind: 'NOT_FOUND' };
    if (!awaitsEvidenceBundle(request) || !request.extraction) return { kind: 'NOT_APPROVED', status: request.status };
    if (request.emergency && this.d.emergencyOpen !== true) return { kind: 'NOT_APPROVED', status: request.status };
    if (!this.d.extractor.accountsOf) throw new Error('대상자를 계정으로 잇는 원천이 없다');
    return {
      kind: 'OK',
      request,
      dataItems: request.extraction.dataItems,
      period: effectivePeriod(request, request.extraction),
      accountIds: await this.d.extractor.accountsOf(request),
    };
  }

  /** 증거 묶음에서 만든 제출 파일을 승인된 요청에 붙인다. 그사이 다른 쪽이 먼저 뽑았으면 409다 */
  async attachEvidence(requestId: string, file: { readonly bytes: Uint8Array; readonly mediaType: ComplianceDocumentMediaType }): Promise<{ documentId: string }> {
    const request = await this.d.records.findDataRequest(requestId);
    if (!request) throw notFound();
    if (!awaitsEvidenceBundle(request)) throw stateConflict(`증거 묶음으로 내기로 승인한 요청에만 파일을 붙일 수 있습니다(지금 ${request.status})`);
    this.#assertEmergencyOpen(request);
    const done = await this.#attach(request, file, this.d.clock.now());
    if (done) return { documentId: done.documentId };
    const now = await this.d.records.findDataRequest(requestId);
    if (now && now.status !== 'APPROVED') throw stateConflict(`다른 요청이 먼저 처리했습니다(지금 ${now.status})`);
    throw new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다', detail: '제출 파일을 저장하지 못했습니다', retryAfterSeconds: 5 });
  }

  #extractFailed(result: Exclude<DataRequestExtractResult, 'ok'>): undefined {
    this.d.extractSignals?.extracted(result);
    return undefined;
  }

  async #view(request: DataRequestRecord, actor: ComplianceOperatorActor): Promise<unknown> {
    if (!isDataRequestFullView(actor.role)) return dataRequestSummaryView(request, this.d.clock.now());
    const [documents, decisions, ledger] = await Promise.all([
      this.d.records.documentsOfOwner('DATA_REQUEST', request.requestId),
      this.d.records.decisionsOf(request.requestId),
      this.d.records.findProvisionLedger(request.requestId),
    ]);
    return dataRequestFullView(request, { nowMs: this.d.clock.now(), documents, decisions, viewerId: actor.accountId, ...(ledger ? { ledger } : {}) });
  }
}

