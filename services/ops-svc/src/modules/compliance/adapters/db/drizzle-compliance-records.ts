// 운영 법정 기록 저장소(F-07-11, ops 0047). 자료 요청·사고·접속기록 점검·문서 메타데이터를 DB에 둔다.
// 바이트는 DB에 넣지 않는다(Blob 포트가 맡는다). 목록은 법정 기록 수가 적어 DB에서 거른 뒤 커서를 JS에서 자른다.
import type { Database } from '@peaket/platform';
import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import type { ComplianceDocumentOwnerKind, ComplianceDocumentRecord, ComplianceScanStatus } from '../../domain/compliance-document.js';
import type { AccessFindingRecord, AccessReviewRecord } from '../../domain/access-review.js';
import type { ProvisionCount } from '../../domain/provision-statistics.js';
import type { DataRequestDecisionRecord, DataRequestExtraction, DataRequestRecord, ProvisionLedgerRecord } from '../../domain/data-request.js';
import type { IncidentFilingRecord, IncidentRecord } from '../../domain/incident.js';
import type {
  AccessReviewListQuery,
  AccessReviewStore,
  ApprovedExtractionBacklog,
  ComplianceDocumentStore,
  ComplianceRecordsStore,
  DataRequestListQuery,
  DataRequestListResult,
  DataRequestStore,
  IncidentListQuery,
  IncidentStore,
} from '../../domain/ports.js';
import { accessFinding, accessReview, complianceDocument, dataRequest, dataRequestApproval, incidentFiling, provisionLedger, securityIncident } from './schema.js';

type RequestRow = typeof dataRequest.$inferSelect;
type DecisionRow = typeof dataRequestApproval.$inferSelect;
type LedgerRow = typeof provisionLedger.$inferSelect;
type IncidentRow = typeof securityIncident.$inferSelect;
type FilingRow = typeof incidentFiling.$inferSelect;
type ReviewRow = typeof accessReview.$inferSelect;
type FindingRow = typeof accessFinding.$inferSelect;
type DocumentRow = typeof complianceDocument.$inferSelect;

const requestOf = (r: RequestRow): DataRequestRecord => {
  const scope = r.extractionScope as unknown as
    | { dataItems: DataRequestExtraction['dataItems']; periodFromMs?: number; periodToMs?: number; rowCounts?: Record<string, number>; reason: string; requestedAtMs: number; requesterRole: 'operator' | 'commander' }
    | null;
  const extraction: DataRequestExtraction | undefined =
    scope && r.extractionRequestedBy && r.approvalExpiresAt
      ? { ...scope, requestedBy: r.extractionRequestedBy, approvalExpiresAtMs: r.approvalExpiresAt.getTime() }
      : undefined;
  return {
    requestId: r.id,
    requestedBy: r.requestedBy,
    idempotencyKey: r.idempotencyKey,
    requestHash: r.requestHash,
    requester: r.requester as DataRequestRecord['requester'],
    agencyName: r.agencyName,
    kind: r.kind as DataRequestRecord['kind'],
    receivedAtMs: r.receivedAt.getTime(),
    dueAtMs: r.dueAt.getTime(),
    legalBasis: r.legalBasis,
    purpose: r.purpose,
    subjects: r.subjects.map((s) => ({ kind: s.kind as DataRequestRecord['subjects'][number]['kind'], value: s.value })),
    dataItems: r.dataItems as DataRequestRecord['dataItems'],
    ...(r.periodFrom ? { periodFromMs: r.periodFrom.getTime() } : {}),
    ...(r.periodTo ? { periodToMs: r.periodTo.getTime() } : {}),
    checklist: r.checklist as unknown as DataRequestRecord['checklist'],
    ...(r.emergency ? { emergency: r.emergency as unknown as NonNullable<DataRequestRecord['emergency']> } : {}),
    note: r.note,
    status: r.status as DataRequestRecord['status'],
    ...(r.refusalReason ? { refusalReason: r.refusalReason } : {}),
    ...(extraction ? { extraction } : {}),
    ...(r.submissionSha256 ? { submissionSha256: new Uint8Array(r.submissionSha256) } : {}),
    ...(r.submittedAt ? { submittedAtMs: r.submittedAt.getTime() } : {}),
    ...(r.retainUntil ? { retainUntilMs: r.retainUntil.getTime() } : {}),
    version: r.version,
    createdAtMs: r.createdAt.getTime(),
    updatedAtMs: r.updatedAt.getTime(),
  };
};

/** jsonb extraction_scope에는 승인 대기의 범위·사유·행 수만 둔다. 요청자·만료는 각 칸에 둔다(data.md) */
const extractionScopeOf = (x: DataRequestExtraction | undefined): Record<string, unknown> | null =>
  x
    ? {
        dataItems: [...x.dataItems],
        ...(x.periodFromMs !== undefined ? { periodFromMs: x.periodFromMs } : {}),
        ...(x.periodToMs !== undefined ? { periodToMs: x.periodToMs } : {}),
        ...(x.rowCounts ? { rowCounts: { ...x.rowCounts } } : {}),
        ...(x.fileSource ? { fileSource: x.fileSource } : {}),
        reason: x.reason,
        requestedAtMs: x.requestedAtMs,
        requesterRole: x.requesterRole,
      }
    : null;

const decisionOf = (r: DecisionRow): DataRequestDecisionRecord => ({
  decisionId: r.id,
  requestId: r.requestId,
  ...(r.requesterId ? { requesterId: r.requesterId } : {}),
  ...(r.deciderId ? { deciderId: r.deciderId } : {}),
  decision: r.decision as DataRequestDecisionRecord['decision'],
  ...(r.reason ? { reason: r.reason } : {}),
  decidedAtMs: r.decidedAt.getTime(),
});

const ledgerOf = (r: LedgerRow): ProvisionLedgerRecord => ({
  ledgerId: r.id,
  requestId: r.requestId,
  submittedAtMs: r.submittedAt.getTime(),
  recipient: r.recipient,
  channel: r.channel,
  fileSha256: new Uint8Array(r.fileSha256),
  ...(r.retainUntil ? { retainUntilMs: r.retainUntil.getTime() } : {}),
  createdAtMs: r.createdAt.getTime(),
});

const incidentOf = (r: IncidentRow): IncidentRecord => ({
  incidentId: r.id,
  createdBy: r.createdBy,
  idempotencyKey: r.idempotencyKey,
  requestHash: r.requestHash,
  kind: r.kind as IncidentRecord['kind'],
  awareAtMs: r.awareAt.getTime(),
  ...(r.affectedCount !== null ? { affectedCount: r.affectedCount } : {}),
  sensitiveOrUnique: r.sensitiveOrUnique,
  externalAccess: r.externalAccess,
  summary: r.summary,
  ...(r.outageStartedAt ? { outageStartedAtMs: r.outageStartedAt.getTime() } : {}),
  ...(r.outageEndedAt ? { outageEndedAtMs: r.outageEndedAt.getTime() } : {}),
  ...(r.decision ? { decision: r.decision as IncidentRecord['decision'] } : {}),
  ...(r.decisionReason ? { decisionReason: r.decisionReason } : {}),
  ...(r.decidedBy ? { decidedBy: r.decidedBy } : {}),
  ...(r.decidedAt ? { decidedAtMs: r.decidedAt.getTime() } : {}),
  ...(r.decisionIdempotencyKey ? { decisionIdempotencyKey: r.decisionIdempotencyKey } : {}),
  ...(r.decisionRequestHash ? { decisionRequestHash: r.decisionRequestHash } : {}),
  status: r.status as IncidentRecord['status'],
  ...(r.closureIdempotencyKey ? { closureIdempotencyKey: r.closureIdempotencyKey } : {}),
  ...(r.closureRequestHash ? { closureRequestHash: r.closureRequestHash } : {}),
  ...(r.closedAt ? { closedAtMs: r.closedAt.getTime() } : {}),
  duties: r.duties.map((d) => ({ duty: d.duty as IncidentRecord['duties'][number]['duty'], dueAtMs: d.dueAtMs })),
  version: r.version,
  createdAtMs: r.createdAt.getTime(),
  updatedAtMs: r.updatedAt.getTime(),
});

const filingOf = (r: FilingRow): IncidentFilingRecord => ({
  filingId: r.id,
  incidentId: r.incidentId,
  duty: r.duty as IncidentFilingRecord['duty'],
  ...(r.dueAt ? { dueAtMs: r.dueAt.getTime() } : {}),
  channel: r.channel,
  doneAtMs: r.doneAt.getTime(),
  summary: r.summary,
  createdAtMs: r.createdAt.getTime(),
});

const reviewOf = (r: ReviewRow): AccessReviewRecord => ({
  reviewId: r.id,
  period: r.period,
  windowFromMs: r.windowFrom.getTime(),
  windowToMs: r.windowTo.getTime(),
  reviewerId: r.reviewer,
  dueAtMs: r.dueAt.getTime(),
  ...(r.completedAt ? { completedAtMs: r.completedAt.getTime() } : {}),
  version: r.version,
  createdAtMs: r.createdAt.getTime(),
  updatedAtMs: r.updatedAt.getTime(),
});

const findingOf = (r: FindingRow): AccessFindingRecord => ({
  findingId: r.id,
  reviewId: r.reviewId,
  rule: r.rule as AccessFindingRecord['rule'],
  subjectAccountId: r.subjectAccountId,
  detectedAtMs: r.detectedAt.getTime(),
  ...(r.reason ? { reason: r.reason } : {}),
  ...(r.action ? { action: r.action as AccessFindingRecord['action'] } : {}),
  selfReviewDemo: r.selfReviewDemo,
  ...(r.closedBy ? { closedBy: r.closedBy } : {}),
  ...(r.closedAt ? { closedAtMs: r.closedAt.getTime() } : {}),
  version: r.version,
  createdAtMs: r.createdAt.getTime(),
  updatedAtMs: r.updatedAt.getTime(),
});

const documentOf = (r: DocumentRow): ComplianceDocumentRecord => ({
  documentId: r.id,
  ownerKind: r.ownerKind as ComplianceDocumentOwnerKind,
  ownerId: r.ownerId,
  kind: r.kind as ComplianceDocumentRecord['kind'],
  mediaType: r.mediaType as ComplianceDocumentRecord['mediaType'],
  sizeBytes: r.sizeBytes,
  sha256: Buffer.from(r.sha256).toString('hex'),
  scanStatus: r.scanStatus as ComplianceScanStatus,
  originalName: r.originalName,
  objectKey: r.objectKey,
  uploadedBy: r.uploadedBy,
  uploadedAtMs: r.uploadedAt.getTime(),
});

const at = (ms: number | undefined): Date | null => (ms === undefined ? null : new Date(ms));
const uuidOrNull = (v: string | undefined): string | null => v ?? null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 모양이 UUID가 아닌 ID는 DB에 묻지 않고 없는 것으로 본다(잘못된 형식이 500이 되지 않게) */
const isUuid = (v: string): boolean => UUID.test(v);

export class DrizzleComplianceRecords implements ComplianceRecordsStore, DataRequestStore, IncidentStore, AccessReviewStore, ComplianceDocumentStore {
  constructor(private readonly database: Database) {}

  async insertDataRequest(r: DataRequestRecord): Promise<void> {
    await this.database.db.insert(dataRequest).values({
      id: r.requestId,
      requestedBy: r.requestedBy,
      idempotencyKey: r.idempotencyKey,
      requestHash: r.requestHash,
      requester: r.requester,
      agencyName: r.agencyName,
      kind: r.kind,
      receivedAt: new Date(r.receivedAtMs),
      dueAt: new Date(r.dueAtMs),
      legalBasis: r.legalBasis,
      purpose: r.purpose,
      subjects: r.subjects.map((s) => ({ ...s })),
      dataItems: [...r.dataItems],
      periodFrom: at(r.periodFromMs),
      periodTo: at(r.periodToMs),
      checklist: { ...r.checklist },
      emergency: r.emergency ? { ...r.emergency } : null,
      legalBasisChecked: r.checklist.legalBasisChecked,
      note: r.note,
      status: r.status,
      refusalReason: r.refusalReason ?? null,
      extractionScope: extractionScopeOf(r.extraction) as never,
      extractionRequestedBy: r.extraction ? r.extraction.requestedBy : null,
      approvalExpiresAt: r.extraction ? new Date(r.extraction.approvalExpiresAtMs) : null,
      submissionSha256: r.submissionSha256 ? Buffer.from(r.submissionSha256) : null,
      submittedAt: at(r.submittedAtMs),
      retainUntil: at(r.retainUntilMs),
      version: r.version,
      createdAt: new Date(r.createdAtMs),
      updatedAt: new Date(r.updatedAtMs),
    });
  }

  async findDataRequest(requestId: string): Promise<DataRequestRecord | undefined> {
    if (!isUuid(requestId)) return undefined;
    const rows = await this.database.db.select().from(dataRequest).where(eq(dataRequest.id, requestId)).limit(1);
    return rows[0] ? requestOf(rows[0]) : undefined;
  }

  async findDataRequestByIdempotency(requestedBy: string, idempotencyKey: string): Promise<DataRequestRecord | undefined> {
    const rows = await this.database.db
      .select()
      .from(dataRequest)
      .where(and(eq(dataRequest.requestedBy, requestedBy), eq(dataRequest.idempotencyKey, idempotencyKey)))
      .limit(1);
    return rows[0] ? requestOf(rows[0]) : undefined;
  }

  async listDataRequests(q: DataRequestListQuery): Promise<DataRequestListResult> {
    const rows = await this.database.db
      .select()
      .from(dataRequest)
      .where(and(q.statuses && q.statuses.length > 0 ? inArray(dataRequest.status, [...q.statuses]) : undefined, q.excludeAwaitingBundle ? sql`${dataRequest.extractionScope} ->> 'fileSource' is distinct from 'EVIDENCE_BUNDLE'` : undefined))
      .orderBy(q.sort === 'LATEST' ? desc(dataRequest.createdAt) : asc(dataRequest.dueAt), asc(dataRequest.id));
    const at = q.cursor ? rows.findIndex((r) => r.id === q.cursor) : -1;
    const start = at >= 0 ? at + 1 : 0;
    const page = rows.slice(start, start + q.limit);
    const nextCursor = start + page.length < rows.length ? (page.at(-1)?.id ?? null) : null;
    return { items: page.map(requestOf), nextCursor };
  }

  async saveDataRequest(next: DataRequestRecord, expectedVersion: number): Promise<boolean> {
    const updated = await this.database.db
      .update(dataRequest)
      .set({
        status: next.status,
        refusalReason: next.refusalReason ?? null,
        extractionScope: extractionScopeOf(next.extraction) as never,
        extractionRequestedBy: next.extraction ? next.extraction.requestedBy : null,
        approvalExpiresAt: next.extraction ? new Date(next.extraction.approvalExpiresAtMs) : null,
        submissionSha256: next.submissionSha256 ? Buffer.from(next.submissionSha256) : null,
        submittedAt: at(next.submittedAtMs),
        retainUntil: at(next.retainUntilMs),
        emergency: next.emergency ? { ...next.emergency } : null,
        version: next.version,
        updatedAt: new Date(next.updatedAtMs),
      })
      .where(and(eq(dataRequest.id, next.requestId), eq(dataRequest.version, expectedVersion)))
      .returning({ id: dataRequest.id });
    return updated.length > 0;
  }

  async insertDataRequestDecision(d: DataRequestDecisionRecord): Promise<void> {
    await this.database.db.insert(dataRequestApproval).values({
      id: d.decisionId,
      requestId: d.requestId,
      requesterId: uuidOrNull(d.requesterId),
      deciderId: uuidOrNull(d.deciderId),
      decision: d.decision,
      reason: d.reason ?? null,
      decidedAt: new Date(d.decidedAtMs),
    });
  }

  async decisionsOf(requestId: string): Promise<readonly DataRequestDecisionRecord[]> {
    const rows = await this.database.db.select().from(dataRequestApproval).where(eq(dataRequestApproval.requestId, requestId)).orderBy(asc(dataRequestApproval.decidedAt));
    return rows.map(decisionOf);
  }

  async decisionsOfRequests(requestIds: readonly string[]): Promise<readonly DataRequestDecisionRecord[]> {
    if (requestIds.length === 0) return [];
    const rows = await this.database.db
      .select()
      .from(dataRequestApproval)
      .where(inArray(dataRequestApproval.requestId, [...requestIds]))
      .orderBy(asc(dataRequestApproval.decidedAt));
    return rows.map(decisionOf);
  }

  async decideDataRequest(next: DataRequestRecord, decision: DataRequestDecisionRecord, expectedVersion: number): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      const updated = await tx
        .update(dataRequest)
        .set({
          status: next.status,
          refusalReason: next.refusalReason ?? null,
          extractionScope: extractionScopeOf(next.extraction) as never,
          extractionRequestedBy: next.extraction ? next.extraction.requestedBy : null,
          approvalExpiresAt: next.extraction ? new Date(next.extraction.approvalExpiresAtMs) : null,
          version: next.version,
          updatedAt: new Date(next.updatedAtMs),
        })
        .where(and(eq(dataRequest.id, next.requestId), eq(dataRequest.version, expectedVersion)))
        .returning({ id: dataRequest.id });
      if (updated.length === 0) return false;
      await tx.insert(dataRequestApproval).values({
        id: decision.decisionId,
        requestId: decision.requestId,
        requesterId: uuidOrNull(decision.requesterId),
        deciderId: uuidOrNull(decision.deciderId),
        decision: decision.decision,
        reason: decision.reason ?? null,
        decidedAt: new Date(decision.decidedAtMs),
      });
      return true;
    });
  }

  async insertProvisionLedger(l: ProvisionLedgerRecord): Promise<void> {
    await this.database.db.insert(provisionLedger).values({
      id: l.ledgerId,
      requestId: l.requestId,
      submittedAt: new Date(l.submittedAtMs),
      recipient: l.recipient,
      channel: l.channel,
      fileSha256: Buffer.from(l.fileSha256),
      retainUntil: at(l.retainUntilMs),
      createdAt: new Date(l.createdAtMs),
    });
  }

  async findProvisionLedger(requestId: string): Promise<ProvisionLedgerRecord | undefined> {
    const rows = await this.database.db.select().from(provisionLedger).where(eq(provisionLedger.requestId, requestId)).limit(1);
    return rows[0] ? ledgerOf(rows[0]) : undefined;
  }

  async provisionCounts({ fromMs, toMs }: { readonly fromMs: number; readonly toMs: number }): Promise<readonly ProvisionCount[]> {
    const { rows } = await this.database.db.execute(sql`
      select r.kind, r.agency_name, count(*)::int as documents,
        case when bool_or(r.subjects_erased_at is not null) then null else sum(jsonb_array_length(r.subjects))::int end as subjects
      from provision_ledger l join data_request r on r.id = l.request_id
      where l.submitted_at >= ${new Date(fromMs)}::timestamptz and l.submitted_at < ${new Date(toMs)}::timestamptz
      group by r.kind, r.agency_name
      order by r.kind, r.agency_name collate "C"`);
    return (rows as { kind: ProvisionCount['kind']; agency_name: string; documents: number; subjects: number | null }[]).map((r) => ({ kind: r.kind, agencyName: r.agency_name, documents: r.documents, subjects: r.subjects }));
  }

  async findProvisionLedgers(requestIds: readonly string[]): Promise<readonly ProvisionLedgerRecord[]> {
    if (requestIds.length === 0) return [];
    const rows = await this.database.db.select().from(provisionLedger).where(inArray(provisionLedger.requestId, [...requestIds]));
    return rows.map(ledgerOf);
  }

  async submitDataRequest(next: DataRequestRecord, ledger: ProvisionLedgerRecord, expectedVersion: number): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      const updated = await tx
        .update(dataRequest)
        .set({
          status: next.status,
          submissionSha256: next.submissionSha256 ? Buffer.from(next.submissionSha256) : null,
          submittedAt: at(next.submittedAtMs),
          retainUntil: at(next.retainUntilMs),
          version: next.version,
          updatedAt: new Date(next.updatedAtMs),
        })
        .where(and(eq(dataRequest.id, next.requestId), eq(dataRequest.version, expectedVersion)))
        .returning({ id: dataRequest.id });
      if (updated.length === 0) return false;
      await tx.insert(provisionLedger).values({
        id: ledger.ledgerId,
        requestId: ledger.requestId,
        submittedAt: new Date(ledger.submittedAtMs),
        recipient: ledger.recipient,
        channel: ledger.channel,
        fileSha256: Buffer.from(ledger.fileSha256),
        retainUntil: at(ledger.retainUntilMs),
        createdAt: new Date(ledger.createdAtMs),
      });
      return true;
    });
  }

  async extractDataRequest(next: DataRequestRecord, document: ComplianceDocumentRecord, expectedVersion: number): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      const updated = await tx
        .update(dataRequest)
        .set({
          status: next.status,
          submissionSha256: next.submissionSha256 ? Buffer.from(next.submissionSha256) : null,
          version: next.version,
          updatedAt: new Date(next.updatedAtMs),
        })
        .where(and(eq(dataRequest.id, next.requestId), eq(dataRequest.version, expectedVersion)))
        .returning({ id: dataRequest.id });
      if (updated.length === 0) return false;
      await tx.insert(complianceDocument).values({
        id: document.documentId,
        ownerKind: document.ownerKind,
        ownerId: document.ownerId,
        kind: document.kind,
        mediaType: document.mediaType,
        sizeBytes: document.sizeBytes,
        sha256: Buffer.from(document.sha256, 'hex'),
        scanStatus: document.scanStatus,
        originalName: document.originalName,
        objectKey: document.objectKey,
        uploadedBy: document.uploadedBy,
        uploadedAt: new Date(document.uploadedAtMs),
      });
      return true;
    });
  }

  async approvedExtractionBacklog(): Promise<ApprovedExtractionBacklog> {
    // 한 문장: APPROVED 건(status·due_at 색인)마다 가장 늦은 APPROVED 결정(request_id·decided_at 색인)을 옆으로 붙여 센다
    const result = await this.database.db.execute(sql`
      select count(*) filter (where r.extraction_scope ->> 'fileSource' is distinct from 'EVIDENCE_BUNDLE')::int as n,
             min(a.approved_at) filter (where r.extraction_scope ->> 'fileSource' is distinct from 'EVIDENCE_BUNDLE') as oldest_approved_at, min(r.due_at) as earliest_due_at
      from data_request r
      left join lateral (
        select max(d.decided_at) as approved_at from data_request_approval d where d.request_id = r.id and d.decision = 'APPROVED'
      ) a on true
      where r.status = 'APPROVED'`);
    const row = result.rows[0] as { n: number | string; oldest_approved_at: Date | string | null; earliest_due_at: Date | string | null } | undefined;
    const msOf = (v: Date | string | null | undefined): number | null => (v === null || v === undefined ? null : new Date(v).getTime());
    return { count: Number(row?.n ?? 0), oldestApprovedAtMs: msOf(row?.oldest_approved_at), earliestDueAtMs: msOf(row?.earliest_due_at) };
  }

  async insertIncident(i: IncidentRecord): Promise<void> {
    await this.database.db.insert(securityIncident).values({
      id: i.incidentId,
      createdBy: i.createdBy,
      idempotencyKey: i.idempotencyKey,
      requestHash: i.requestHash,
      kind: i.kind,
      awareAt: new Date(i.awareAtMs),
      affectedCount: i.affectedCount ?? null,
      sensitiveOrUnique: i.sensitiveOrUnique,
      externalAccess: i.externalAccess,
      summary: i.summary,
      outageStartedAt: at(i.outageStartedAtMs),
      outageEndedAt: at(i.outageEndedAtMs),
      decision: i.decision ?? null,
      decisionReason: i.decisionReason ?? null,
      decidedBy: uuidOrNull(i.decidedBy),
      decidedAt: at(i.decidedAtMs),
      decisionIdempotencyKey: uuidOrNull(i.decisionIdempotencyKey),
      decisionRequestHash: i.decisionRequestHash ?? null,
      status: i.status,
      closureIdempotencyKey: uuidOrNull(i.closureIdempotencyKey),
      closureRequestHash: i.closureRequestHash ?? null,
      closedAt: at(i.closedAtMs),
      duties: i.duties.map((d) => ({ ...d })),
      version: i.version,
      createdAt: new Date(i.createdAtMs),
      updatedAt: new Date(i.updatedAtMs),
    });
  }

  async findIncident(incidentId: string): Promise<IncidentRecord | undefined> {
    if (!isUuid(incidentId)) return undefined;
    const rows = await this.database.db.select().from(securityIncident).where(eq(securityIncident.id, incidentId)).limit(1);
    return rows[0] ? incidentOf(rows[0]) : undefined;
  }

  async findIncidentByIdempotency(createdBy: string, idempotencyKey: string): Promise<IncidentRecord | undefined> {
    const rows = await this.database.db
      .select()
      .from(securityIncident)
      .where(and(eq(securityIncident.createdBy, createdBy), eq(securityIncident.idempotencyKey, idempotencyKey)))
      .limit(1);
    return rows[0] ? incidentOf(rows[0]) : undefined;
  }

  async listIncidents(q: IncidentListQuery): Promise<readonly IncidentRecord[]> {
    const rows = await this.database.db
      .select()
      .from(securityIncident)
      .where(q.statuses && q.statuses.length > 0 ? inArray(securityIncident.status, [...q.statuses]) : undefined)
      .orderBy(desc(securityIncident.createdAt), desc(securityIncident.id));
    return rows.map(incidentOf);
  }

  async saveIncident(next: IncidentRecord, expectedVersion: number): Promise<boolean> {
    const updated = await this.database.db
      .update(securityIncident)
      .set({
        decision: next.decision ?? null,
        decisionReason: next.decisionReason ?? null,
        decidedBy: uuidOrNull(next.decidedBy),
        decidedAt: at(next.decidedAtMs),
        decisionIdempotencyKey: uuidOrNull(next.decisionIdempotencyKey),
        decisionRequestHash: next.decisionRequestHash ?? null,
        status: next.status,
        closureIdempotencyKey: uuidOrNull(next.closureIdempotencyKey),
        closureRequestHash: next.closureRequestHash ?? null,
        closedAt: at(next.closedAtMs),
        duties: next.duties.map((d) => ({ duty: d.duty, dueAtMs: d.dueAtMs })),
        version: next.version,
        updatedAt: new Date(next.updatedAtMs),
      })
      .where(and(eq(securityIncident.id, next.incidentId), eq(securityIncident.version, expectedVersion)))
      .returning({ id: securityIncident.id });
    return updated.length > 0;
  }

  async insertIncidentFiling(f: IncidentFilingRecord): Promise<void> {
    await this.database.db.insert(incidentFiling).values({
      id: f.filingId,
      incidentId: f.incidentId,
      duty: f.duty,
      dueAt: at(f.dueAtMs),
      channel: f.channel,
      doneAt: new Date(f.doneAtMs),
      summary: f.summary,
      createdAt: new Date(f.createdAtMs),
    });
  }

  async filingsOf(incidentId: string): Promise<readonly IncidentFilingRecord[]> {
    const rows = await this.database.db.select().from(incidentFiling).where(eq(incidentFiling.incidentId, incidentId)).orderBy(asc(incidentFiling.doneAt), asc(incidentFiling.id));
    return rows.map(filingOf);
  }

  async filingsOfIncidents(incidentIds: readonly string[]): Promise<readonly IncidentFilingRecord[]> {
    if (incidentIds.length === 0) return [];
    const rows = await this.database.db
      .select()
      .from(incidentFiling)
      .where(inArray(incidentFiling.incidentId, [...incidentIds]))
      .orderBy(asc(incidentFiling.doneAt), asc(incidentFiling.id));
    return rows.map(filingOf);
  }

  async insertAccessReview(r: AccessReviewRecord): Promise<void> {
    await this.database.db.insert(accessReview).values({
      id: r.reviewId,
      period: r.period,
      windowFrom: new Date(r.windowFromMs),
      windowTo: new Date(r.windowToMs),
      reviewer: r.reviewerId,
      dueAt: new Date(r.dueAtMs),
      completedAt: at(r.completedAtMs),
      version: r.version,
      createdAt: new Date(r.createdAtMs),
      updatedAt: new Date(r.updatedAtMs),
    });
  }

  async findAccessReview(reviewId: string): Promise<AccessReviewRecord | undefined> {
    if (!isUuid(reviewId)) return undefined;
    const rows = await this.database.db.select().from(accessReview).where(eq(accessReview.id, reviewId)).limit(1);
    return rows[0] ? reviewOf(rows[0]) : undefined;
  }

  async listAccessReviews(q: AccessReviewListQuery): Promise<readonly AccessReviewRecord[]> {
    const rows = await this.database.db
      .select()
      .from(accessReview)
      .where(q.period ? eq(accessReview.period, q.period) : undefined)
      .orderBy(desc(accessReview.period), asc(accessReview.id));
    return rows.map(reviewOf);
  }

  async saveAccessReview(next: AccessReviewRecord, expectedVersion: number): Promise<boolean> {
    const updated = await this.database.db
      .update(accessReview)
      .set({ completedAt: at(next.completedAtMs), version: next.version, updatedAt: new Date(next.updatedAtMs) })
      .where(and(eq(accessReview.id, next.reviewId), eq(accessReview.version, expectedVersion)))
      .returning({ id: accessReview.id });
    return updated.length > 0;
  }

  async advanceAccessReviewWindow(reviewId: string, windowToMs: number): Promise<void> {
    // 늦게 끝난 병렬 실행이 window_to를 뒤로 돌리지 않게 앞으로만 전진한다.
    await this.database.db
      .update(accessReview)
      .set({ windowTo: new Date(windowToMs), updatedAt: new Date(windowToMs) })
      .where(and(eq(accessReview.id, reviewId), lt(accessReview.windowTo, new Date(windowToMs))));
  }

  async insertAccessFinding(f: AccessFindingRecord): Promise<void> {
    await this.database.db.insert(accessFinding).values({
      id: f.findingId,
      reviewId: f.reviewId,
      rule: f.rule,
      subjectAccountId: f.subjectAccountId,
      detectedAt: new Date(f.detectedAtMs),
      reason: f.reason ?? null,
      action: f.action ?? null,
      selfReviewDemo: f.selfReviewDemo,
      closedBy: uuidOrNull(f.closedBy),
      closedAt: at(f.closedAtMs),
      version: f.version,
      createdAt: new Date(f.createdAtMs),
      updatedAt: new Date(f.updatedAtMs),
    });
  }

  async findAccessFinding(findingId: string): Promise<AccessFindingRecord | undefined> {
    if (!isUuid(findingId)) return undefined;
    const rows = await this.database.db.select().from(accessFinding).where(eq(accessFinding.id, findingId)).limit(1);
    return rows[0] ? findingOf(rows[0]) : undefined;
  }

  async findingsOfReview(reviewId: string): Promise<readonly AccessFindingRecord[]> {
    const rows = await this.database.db.select().from(accessFinding).where(eq(accessFinding.reviewId, reviewId)).orderBy(asc(accessFinding.detectedAt), asc(accessFinding.id));
    return rows.map(findingOf);
  }

  async findingsOfReviews(reviewIds: readonly string[]): Promise<readonly AccessFindingRecord[]> {
    if (reviewIds.length === 0) return [];
    const rows = await this.database.db
      .select()
      .from(accessFinding)
      .where(inArray(accessFinding.reviewId, [...reviewIds]))
      .orderBy(asc(accessFinding.detectedAt), asc(accessFinding.id));
    return rows.map(findingOf);
  }

  async saveAccessFinding(next: AccessFindingRecord, expectedVersion: number): Promise<boolean> {
    const updated = await this.database.db
      .update(accessFinding)
      .set({
        reason: next.reason ?? null,
        action: next.action ?? null,
        selfReviewDemo: next.selfReviewDemo,
        closedBy: uuidOrNull(next.closedBy),
        closedAt: at(next.closedAtMs),
        version: next.version,
        updatedAt: new Date(next.updatedAtMs),
      })
      .where(and(eq(accessFinding.id, next.findingId), eq(accessFinding.version, expectedVersion)))
      .returning({ id: accessFinding.id });
    return updated.length > 0;
  }

  async insertDocument(d: ComplianceDocumentRecord): Promise<void> {
    await this.database.db.insert(complianceDocument).values({
      id: d.documentId,
      ownerKind: d.ownerKind,
      ownerId: d.ownerId,
      kind: d.kind,
      mediaType: d.mediaType,
      sizeBytes: d.sizeBytes,
      sha256: Buffer.from(d.sha256, 'hex'),
      scanStatus: d.scanStatus,
      originalName: d.originalName,
      objectKey: d.objectKey,
      uploadedBy: d.uploadedBy,
      uploadedAt: new Date(d.uploadedAtMs),
    });
  }

  async findDocument(documentId: string): Promise<ComplianceDocumentRecord | undefined> {
    if (!isUuid(documentId)) return undefined;
    const rows = await this.database.db.select().from(complianceDocument).where(eq(complianceDocument.id, documentId)).limit(1);
    return rows[0] ? documentOf(rows[0]) : undefined;
  }

  async documentsOfOwner(ownerKind: ComplianceDocumentOwnerKind, ownerId: string): Promise<readonly ComplianceDocumentRecord[]> {
    if (!isUuid(ownerId)) return [];
    const rows = await this.database.db
      .select()
      .from(complianceDocument)
      .where(and(eq(complianceDocument.ownerKind, ownerKind), eq(complianceDocument.ownerId, ownerId)))
      .orderBy(asc(complianceDocument.uploadedAt), asc(complianceDocument.id));
    return rows.map(documentOf);
  }

  async documentsOfOwners(ownerKind: ComplianceDocumentOwnerKind, ownerIds: readonly string[]): Promise<readonly ComplianceDocumentRecord[]> {
    if (ownerIds.length === 0) return [];
    const rows = await this.database.db
      .select()
      .from(complianceDocument)
      .where(and(eq(complianceDocument.ownerKind, ownerKind), inArray(complianceDocument.ownerId, [...ownerIds])))
      .orderBy(asc(complianceDocument.uploadedAt), asc(complianceDocument.id));
    return rows.map(documentOf);
  }

  async pendingDocuments(limit: number): Promise<readonly ComplianceDocumentRecord[]> {
    const rows = await this.database.db
      .select()
      .from(complianceDocument)
      .where(eq(complianceDocument.scanStatus, 'PENDING'))
      .orderBy(asc(complianceDocument.uploadedAt), asc(complianceDocument.id))
      .limit(limit);
    return rows.map(documentOf);
  }

  async saveDocumentScan(documentId: string, scanStatus: ComplianceScanStatus): Promise<boolean> {
    const out = await this.database.db
      .update(complianceDocument)
      .set({ scanStatus })
      .where(and(eq(complianceDocument.id, documentId), eq(complianceDocument.scanStatus, 'PENDING')))
      .returning({ id: complianceDocument.id });
    return out.length > 0;
  }
}
