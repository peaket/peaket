// 메모리 법정 기록 저장소(F-07-11). 단위 시험과 local 메모리 조립이 쓴다.
// 자료 요청·사고·접속기록 점검·문서 메타데이터를 한 객체에 둔다. 바이트는 여기에 두지 않는다(Blob 포트가 맡는다).
import type { ProvisionCount } from '../domain/provision-statistics.js';
import type { ComplianceDocumentOwnerKind, ComplianceDocumentRecord, ComplianceScanStatus } from '../domain/compliance-document.js';
import type { AccessFindingRecord, AccessReviewRecord } from '../domain/access-review.js';
import { awaitsEvidenceBundle, type DataRequestDecisionRecord, type DataRequestRecord, type ProvisionLedgerRecord } from '../domain/data-request.js';
import type { IncidentFilingRecord, IncidentRecord } from '../domain/incident.js';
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
} from '../domain/ports.js';

const cloneRequest = (r: DataRequestRecord): DataRequestRecord => ({
  ...r,
  subjects: r.subjects.map((s) => ({ ...s })),
  dataItems: [...r.dataItems],
  checklist: { ...r.checklist },
  ...(r.extraction ? { extraction: { ...r.extraction, dataItems: [...r.extraction.dataItems], ...(r.extraction.rowCounts ? { rowCounts: { ...r.extraction.rowCounts } } : {}) } } : {}),
  ...(r.submissionSha256 ? { submissionSha256: new Uint8Array(r.submissionSha256) } : {}),
});

const cloneIncident = (i: IncidentRecord): IncidentRecord => ({ ...i, duties: i.duties.map((d) => ({ ...d })) });
const cloneReview = (r: AccessReviewRecord): AccessReviewRecord => ({ ...r });
const cloneFinding = (f: AccessFindingRecord): AccessFindingRecord => ({ ...f });
const cloneDocument = (d: ComplianceDocumentRecord): ComplianceDocumentRecord => ({ ...d });
const cloneLedger = (l: ProvisionLedgerRecord): ProvisionLedgerRecord => ({ ...l, fileSha256: new Uint8Array(l.fileSha256) });

export class MemoryComplianceRecords implements ComplianceRecordsStore, DataRequestStore, IncidentStore, AccessReviewStore, ComplianceDocumentStore {
  readonly dataRequests = new Map<string, DataRequestRecord>();
  readonly decisions: DataRequestDecisionRecord[] = [];
  readonly ledgers = new Map<string, ProvisionLedgerRecord>();
  readonly incidents = new Map<string, IncidentRecord>();
  readonly filings: IncidentFilingRecord[] = [];
  readonly reviews = new Map<string, AccessReviewRecord>();
  readonly findings = new Map<string, AccessFindingRecord>();
  readonly documents = new Map<string, ComplianceDocumentRecord>();

  async insertDataRequest(r: DataRequestRecord): Promise<void> {
    this.dataRequests.set(r.requestId, cloneRequest(r));
  }

  async findDataRequest(requestId: string): Promise<DataRequestRecord | undefined> {
    const r = this.dataRequests.get(requestId);
    return r ? cloneRequest(r) : undefined;
  }

  async findDataRequestByIdempotency(requestedBy: string, idempotencyKey: string): Promise<DataRequestRecord | undefined> {
    for (const r of this.dataRequests.values()) if (r.requestedBy === requestedBy && r.idempotencyKey === idempotencyKey) return cloneRequest(r);
    return undefined;
  }

  async listDataRequests(q: DataRequestListQuery): Promise<DataRequestListResult> {
    let items = [...this.dataRequests.values()];
    if (q.statuses && q.statuses.length > 0) items = items.filter((r) => q.statuses!.includes(r.status));
    if (q.excludeAwaitingBundle) items = items.filter((r) => !awaitsEvidenceBundle(r));
    items.sort((a, b) => (q.sort === 'LATEST' ? b.createdAtMs - a.createdAtMs : a.dueAtMs - b.dueAtMs));
    const at = q.cursor ? items.findIndex((r) => r.requestId === q.cursor) : -1;
    const start = at >= 0 ? at + 1 : 0;
    const page = items.slice(start, start + q.limit);
    const nextCursor = start + page.length < items.length ? (page.at(-1)?.requestId ?? null) : null;
    return { items: page.map(cloneRequest), nextCursor };
  }

  async saveDataRequest(next: DataRequestRecord, expectedVersion: number): Promise<boolean> {
    const cur = this.dataRequests.get(next.requestId);
    if (!cur || cur.version !== expectedVersion) return false;
    this.dataRequests.set(next.requestId, cloneRequest(next));
    return true;
  }

  async insertDataRequestDecision(d: DataRequestDecisionRecord): Promise<void> {
    this.decisions.push({ ...d });
  }

  async decisionsOf(requestId: string): Promise<readonly DataRequestDecisionRecord[]> {
    return this.decisions.filter((d) => d.requestId === requestId).map((d) => ({ ...d }));
  }

  async decisionsOfRequests(requestIds: readonly string[]): Promise<readonly DataRequestDecisionRecord[]> {
    const ids = new Set(requestIds);
    return this.decisions.filter((d) => ids.has(d.requestId)).map((d) => ({ ...d }));
  }

  async decideDataRequest(next: DataRequestRecord, decision: DataRequestDecisionRecord, expectedVersion: number): Promise<boolean> {
    const cur = this.dataRequests.get(next.requestId);
    if (!cur || cur.version !== expectedVersion) return false;
    this.dataRequests.set(next.requestId, cloneRequest(next));
    this.decisions.push({ ...decision });
    return true;
  }

  async insertProvisionLedger(l: ProvisionLedgerRecord): Promise<void> {
    this.ledgers.set(l.requestId, cloneLedger(l));
  }

  async findProvisionLedger(requestId: string): Promise<ProvisionLedgerRecord | undefined> {
    const l = this.ledgers.get(requestId);
    return l ? cloneLedger(l) : undefined;
  }

  async provisionCounts({ fromMs, toMs }: { readonly fromMs: number; readonly toMs: number }): Promise<readonly ProvisionCount[]> {
    const counts = new Map<string, ProvisionCount>();
    for (const l of this.ledgers.values()) {
      const r = this.dataRequests.get(l.requestId);
      if (!r || l.submittedAtMs < fromMs || l.submittedAtMs >= toMs) continue;
      const key = `${r.kind} ${r.agencyName}`;
      const prior = counts.get(key) ?? { kind: r.kind, agencyName: r.agencyName, documents: 0, subjects: 0 };
      counts.set(key, { ...prior, documents: prior.documents + 1, subjects: prior.subjects === null || r.subjects.length === 0 ? null : prior.subjects + r.subjects.length });
    }
    return [...counts.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, c]) => c);
  }

  async findProvisionLedgers(requestIds: readonly string[]): Promise<readonly ProvisionLedgerRecord[]> {
    const ids = new Set(requestIds);
    return [...this.ledgers.values()].filter((l) => ids.has(l.requestId)).map(cloneLedger);
  }

  async submitDataRequest(next: DataRequestRecord, ledger: ProvisionLedgerRecord, expectedVersion: number): Promise<boolean> {
    const cur = this.dataRequests.get(next.requestId);
    if (!cur || cur.version !== expectedVersion) return false;
    this.dataRequests.set(next.requestId, cloneRequest(next));
    this.ledgers.set(ledger.requestId, cloneLedger(ledger));
    return true;
  }

  async extractDataRequest(next: DataRequestRecord, document: ComplianceDocumentRecord, expectedVersion: number): Promise<boolean> {
    const cur = this.dataRequests.get(next.requestId);
    if (!cur || cur.version !== expectedVersion) return false;
    this.dataRequests.set(next.requestId, cloneRequest(next));
    this.documents.set(document.documentId, cloneDocument(document));
    return true;
  }

  async approvedExtractionBacklog(): Promise<ApprovedExtractionBacklog> {
    const approved = [...this.dataRequests.values()].filter((r) => r.status === 'APPROVED');
    const waiting = approved.filter((r) => !awaitsEvidenceBundle(r));
    const ids = new Set(waiting.map((r) => r.requestId));
    // 요청마다 가장 늦은 APPROVED 결정이 지금의 승인이다(Drizzle의 lateral max와 같은 뜻)
    const approvedAt = new Map<string, number>();
    for (const d of this.decisions) {
      if (d.decision === 'APPROVED' && ids.has(d.requestId)) approvedAt.set(d.requestId, Math.max(approvedAt.get(d.requestId) ?? -Infinity, d.decidedAtMs));
    }
    const minOf = (xs: readonly number[]): number | null => (xs.length === 0 ? null : Math.min(...xs));
    return {
      count: waiting.length,
      oldestApprovedAtMs: minOf([...approvedAt.values()]),
      earliestDueAtMs: minOf(approved.map((r) => r.dueAtMs)),
    };
  }

  async insertIncident(i: IncidentRecord): Promise<void> {
    this.incidents.set(i.incidentId, cloneIncident(i));
  }

  async findIncident(incidentId: string): Promise<IncidentRecord | undefined> {
    const i = this.incidents.get(incidentId);
    return i ? cloneIncident(i) : undefined;
  }

  async findIncidentByIdempotency(createdBy: string, idempotencyKey: string): Promise<IncidentRecord | undefined> {
    for (const i of this.incidents.values()) if (i.createdBy === createdBy && i.idempotencyKey === idempotencyKey) return cloneIncident(i);
    return undefined;
  }

  async listIncidents(q: IncidentListQuery): Promise<readonly IncidentRecord[]> {
    let items = [...this.incidents.values()];
    if (q.statuses && q.statuses.length > 0) items = items.filter((i) => q.statuses!.includes(i.status));
    return items.map(cloneIncident);
  }

  async saveIncident(next: IncidentRecord, expectedVersion: number): Promise<boolean> {
    const cur = this.incidents.get(next.incidentId);
    if (!cur || cur.version !== expectedVersion) return false;
    this.incidents.set(next.incidentId, cloneIncident(next));
    return true;
  }

  async insertIncidentFiling(f: IncidentFilingRecord): Promise<void> {
    if (this.filings.some((x) => x.filingId === f.filingId)) throw new Error('같은 신고 기록 ID가 이미 있다');
    this.filings.push({ ...f });
  }

  async filingsOf(incidentId: string): Promise<readonly IncidentFilingRecord[]> {
    return this.filings.filter((f) => f.incidentId === incidentId).map((f) => ({ ...f }));
  }

  async filingsOfIncidents(incidentIds: readonly string[]): Promise<readonly IncidentFilingRecord[]> {
    const ids = new Set(incidentIds);
    return this.filings.filter((f) => ids.has(f.incidentId)).map((f) => ({ ...f }));
  }

  async insertAccessReview(r: AccessReviewRecord): Promise<void> {
    this.reviews.set(r.reviewId, cloneReview(r));
  }

  async findAccessReview(reviewId: string): Promise<AccessReviewRecord | undefined> {
    const r = this.reviews.get(reviewId);
    return r ? cloneReview(r) : undefined;
  }

  async listAccessReviews(q: AccessReviewListQuery): Promise<readonly AccessReviewRecord[]> {
    let items = [...this.reviews.values()];
    if (q.period) items = items.filter((r) => r.period === q.period);
    items.sort((a, b) => (a.period === b.period ? a.reviewId.localeCompare(b.reviewId) : b.period.localeCompare(a.period)));
    return items.map(cloneReview);
  }

  async saveAccessReview(next: AccessReviewRecord, expectedVersion: number): Promise<boolean> {
    const cur = this.reviews.get(next.reviewId);
    if (!cur || cur.version !== expectedVersion) return false;
    this.reviews.set(next.reviewId, cloneReview(next));
    return true;
  }

  async advanceAccessReviewWindow(reviewId: string, windowToMs: number): Promise<void> {
    const cur = this.reviews.get(reviewId);
    if (!cur || windowToMs <= cur.windowToMs) return;
    this.reviews.set(reviewId, cloneReview({ ...cur, windowToMs, updatedAtMs: windowToMs }));
  }

  async insertAccessFinding(f: AccessFindingRecord): Promise<void> {
    this.findings.set(f.findingId, cloneFinding(f));
  }

  async findAccessFinding(findingId: string): Promise<AccessFindingRecord | undefined> {
    const f = this.findings.get(findingId);
    return f ? cloneFinding(f) : undefined;
  }

  async findingsOfReview(reviewId: string): Promise<readonly AccessFindingRecord[]> {
    return [...this.findings.values()].filter((f) => f.reviewId === reviewId).sort((a, b) => a.detectedAtMs - b.detectedAtMs).map(cloneFinding);
  }

  async findingsOfReviews(reviewIds: readonly string[]): Promise<readonly AccessFindingRecord[]> {
    const ids = new Set(reviewIds);
    return [...this.findings.values()].filter((f) => ids.has(f.reviewId)).sort((a, b) => a.detectedAtMs - b.detectedAtMs).map(cloneFinding);
  }

  async saveAccessFinding(next: AccessFindingRecord, expectedVersion: number): Promise<boolean> {
    const cur = this.findings.get(next.findingId);
    if (!cur || cur.version !== expectedVersion) return false;
    this.findings.set(next.findingId, cloneFinding(next));
    return true;
  }

  async insertDocument(d: ComplianceDocumentRecord): Promise<void> {
    this.documents.set(d.documentId, cloneDocument(d));
  }

  async findDocument(documentId: string): Promise<ComplianceDocumentRecord | undefined> {
    const d = this.documents.get(documentId);
    return d ? cloneDocument(d) : undefined;
  }

  async documentsOfOwner(ownerKind: ComplianceDocumentOwnerKind, ownerId: string): Promise<readonly ComplianceDocumentRecord[]> {
    return [...this.documents.values()].filter((d) => d.ownerKind === ownerKind && d.ownerId === ownerId).sort((a, b) => a.uploadedAtMs - b.uploadedAtMs).map(cloneDocument);
  }

  async documentsOfOwners(ownerKind: ComplianceDocumentOwnerKind, ownerIds: readonly string[]): Promise<readonly ComplianceDocumentRecord[]> {
    const ids = new Set(ownerIds);
    return [...this.documents.values()].filter((d) => d.ownerKind === ownerKind && ids.has(d.ownerId)).sort((a, b) => a.uploadedAtMs - b.uploadedAtMs).map(cloneDocument);
  }

  async pendingDocuments(limit: number): Promise<readonly ComplianceDocumentRecord[]> {
    return [...this.documents.values()].filter((d) => d.scanStatus === 'PENDING').sort((a, b) => a.uploadedAtMs - b.uploadedAtMs || (a.documentId < b.documentId ? -1 : 1)).slice(0, limit).map(cloneDocument);
  }

  async saveDocumentScan(documentId: string, scanStatus: ComplianceScanStatus): Promise<boolean> {
    const d = this.documents.get(documentId);
    if (!d || d.scanStatus !== 'PENDING') return false;
    this.documents.set(documentId, { ...d, scanStatus });
    return true;
  }
}
