// 법정 자료 요청 유스케이스(F-07-11, FR-034, POL-025, control-tower §9 P1~P8).
// 등록·추출 요청·승인·거부·제출의 상태 전이를 도메인 규칙으로 지키고, 잘못된 전이는 409로 닫는다.
// 추출·제출은 요청자가 아닌 commander가 재인증(act AUTHORITY_DATA, 패스키 포함)한 뒤에만 한다.
import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';
import { ProblemError, uuidv7, type Clock } from '@peaket/platform';
import { extensionOfMediaType, objectKeyOf, type ComplianceDocumentMediaType } from '../domain/compliance-document.js';
import {
  approvalExpiresAtOf,
  checklistFailures,
  cleanDataRequestText,
  cleanSubject,
  DATA_REQUEST_REJECTION_OUTCOMES,
  extractionOutsideScope,
  isDataRequestFullView,
  retainUntilOf,
  type DataItemKind,
  type DataRequestChecklist,
  type DataRequestDecisionRecord,
  type DataRequestExtraction,
  type DataRequestKind,
  type DataRequestRecord,
  type DataRequestRequester,
  type DataRequestStatus,
  type DataRequestSubject,
  type ProvisionLedgerRecord,
} from '../domain/data-request.js';
import type { AuthorityDataCounter, AuthorityExtractor, ComplianceAudit, ComplianceDocumentBlobs, ComplianceRecordsStore, ComplianceReauth } from '../domain/ports.js';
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
const reauthRequired = (): ProblemError => new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });

const hashOf = (value: unknown): string => createHash('sha256').update(canonicalize(value) ?? '', 'utf8').digest('hex');
const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const hexBytes = (hex: string): Uint8Array => Uint8Array.from(Buffer.from(hex, 'hex'));

const emit = async (audit: ComplianceAudit, input: Parameters<NonNullable<ComplianceAudit['event']>>[0]): Promise<void> => {
  if (audit.event) await audit.event(input);
};

export class DataRequests {
  constructor(private readonly d: DataRequestsDeps) {}

  async create(input: DataRequestCreateInput, actor: ComplianceOperatorActor, rawKey: string | undefined): Promise<{ requestId: string; status: 'RECEIVED'; retainUntil?: string }> {
    if (!rawKey) throw invalidKey();
    const requestHash = hashOf(input);
    const existing = await this.d.records.findDataRequestByIdempotency(actor.accountId, rawKey);
    if (existing) {
      if (existing.requestHash !== requestHash) throw reusedKey();
      return { requestId: existing.requestId, status: 'RECEIVED', ...(existing.retainUntilMs !== undefined ? { retainUntil: isoOf(existing.retainUntilMs) } : {}) };
    }

    const failures = checklistFailures(input.checklist, input.kind);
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

    const now = this.d.clock.now();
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
    const request: DataRequestRecord = {
      requestId: uuidv7(this.d.clock),
      requestedBy: actor.accountId,
      idempotencyKey: rawKey,
      requestHash,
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
      note: cleanDataRequestText(input.note ?? ''),
      status: 'RECEIVED',
      ...(retain !== undefined ? { retainUntilMs: retain } : {}),
      version: 1,
      createdAtMs: now,
      updatedAtMs: now,
    };
    try {
      await this.d.records.insertDataRequest(request);
    } catch (e) {
      // 같은 계정·같은 키의 첫 요청이 커밋 전에 겹치면 유일 인덱스가 막는다. 다시 읽어 같은 요청이면 그 결과를 준다
      const again = await this.d.records.findDataRequestByIdempotency(actor.accountId, rawKey);
      if (again && again.requestHash === requestHash) return { requestId: again.requestId, status: 'RECEIVED', ...(again.retainUntilMs !== undefined ? { retainUntil: isoOf(again.retainUntilMs) } : {}) };
      throw e;
    }
    await emit(this.d.audit, {
      action: 'DATA_REQUEST_CREATED',
      recordId: request.requestId,
      actorId: actor.accountId,
      role: actor.role,
      atMs: now,
      detail: { kind: request.kind, requester: request.requester, dueAt: isoOf(request.dueAtMs) },
    });
    return { requestId: request.requestId, status: 'RECEIVED', ...(request.retainUntilMs !== undefined ? { retainUntil: isoOf(request.retainUntilMs) } : {}) };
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
      items: page.items.map((r) =>
        dataRequestFullView(r, {
          nowMs: now,
          documents: documents.filter((d) => d.ownerId === r.requestId),
          decisions: decisions.filter((d) => d.requestId === r.requestId),
          ...(ledgers.find((l) => l.requestId === r.requestId) ? { ledger: ledgers.find((l) => l.requestId === r.requestId)! } : {}),
        }),
      ),
      nextCursor: page.nextCursor,
    };
  }

  async detail(requestId: string, actor: ComplianceOperatorActor): Promise<unknown> {
    let request = await this.d.records.findDataRequest(requestId);
    if (!request) throw notFound();
    request = await this.#expireIfDue(request);
    await emit(this.d.audit, {
      action: 'DATA_REQUEST_VIEWED',
      recordId: request.requestId,
      actorId: actor.accountId,
      role: actor.role,
      atMs: this.d.clock.now(),
      detail: { view: isDataRequestFullView(actor.role) ? 'FULL' : 'SUMMARY' },
    });
    return this.#view(request, actor.role);
  }

  async requestExtraction(requestId: string, input: DataRequestExtractionInput, actor: ComplianceOperatorActor, reauthToken: string | undefined): Promise<unknown> {
    await this.#verifyReauth(actor, reauthToken);
    let request = await this.d.records.findDataRequest(requestId);
    if (!request) throw notFound();
    request = await this.#expireIfDue(request);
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
    return this.#view(next, actor.role);
  }

  async approve(requestId: string, actor: ComplianceOperatorActor, reauthToken: string | undefined): Promise<unknown> {
    await this.#verifyReauth(actor, reauthToken);
    let request = await this.d.records.findDataRequest(requestId);
    if (!request) throw notFound();
    request = await this.#expireIfDue(request);
    if (request.status !== 'PENDING_APPROVAL' || !request.extraction) throw stateConflict(`승인 대기(PENDING_APPROVAL)만 승인할 수 있습니다(지금 ${request.status})`);
    if (request.extraction.requestedBy === actor.accountId) throw selfApproval();

    const now = this.d.clock.now();
    const decision: DataRequestDecisionRecord = {
      decisionId: uuidv7(this.d.clock),
      requestId,
      requesterId: request.extraction.requestedBy,
      deciderId: actor.accountId,
      decision: 'APPROVED',
      decidedAtMs: now,
    };
    const approved: DataRequestRecord = { ...request, status: 'APPROVED', version: request.version + 1, updatedAtMs: now };
    if (!(await this.d.records.decideDataRequest(approved, decision, request.version))) throw stateConflict('다른 요청이 먼저 처리했습니다');
    await emit(this.d.audit, { action: 'DATA_REQUEST_APPROVED', recordId: requestId, actorId: actor.accountId, role: actor.role, atMs: now });

    const extracted = await this.#extract(approved, now);
    return this.#view(extracted ?? approved, actor.role);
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
    return this.#view(next, actor.role);
  }

  async submit(requestId: string, input: DataRequestSubmissionInput, actor: ComplianceOperatorActor): Promise<unknown> {
    const request = await this.d.records.findDataRequest(requestId);
    if (!request) throw notFound();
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
    return this.#view(next, actor.role);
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

  /** 승인된 범위를 뽑아 제출 파일과 SHA-256을 만든다(P7). 원천이 없거나 실패하면 APPROVED에 그대로 둔다 */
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
    } catch {
      return undefined;
    }
    if (!result) return undefined;
    const documentId = uuidv7(this.d.clock);
    const key = objectKeyOf('DATA_REQUEST', approved.requestId, documentId);
    try {
      await this.d.blobs.put(key, result.bytes);
    } catch {
      return undefined;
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
    if (!(await this.d.records.extractDataRequest(next, document, approved.version))) return undefined;
    await emit(this.d.audit, { action: 'DATA_REQUEST_EXTRACTED', recordId: approved.requestId, actorId: 'SYSTEM', role: 'system', atMs: now, detail: { documentId, sha256: sha } });
    return next;
  }

  async #view(request: DataRequestRecord, role: string): Promise<unknown> {
    if (!isDataRequestFullView(role)) return dataRequestSummaryView(request, this.d.clock.now());
    const [documents, decisions, ledger] = await Promise.all([
      this.d.records.documentsOfOwner('DATA_REQUEST', request.requestId),
      this.d.records.decisionsOf(request.requestId),
      this.d.records.findProvisionLedger(request.requestId),
    ]);
    return dataRequestFullView(request, { nowMs: this.d.clock.now(), documents, decisions, ...(ledger ? { ledger } : {}) });
  }
}

