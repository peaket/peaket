// 법정 기록의 응답 모양(F-07-11). 계약(openapi ComplianceDocument·DataRequest·SecurityIncident)과 화면이 읽는 칸만 만든다.
// 개인정보 원문은 계약이 정한 칸(subjects·summary)에만 싣고, SUMMARY에는 기관·종류·기한·상태만 남긴다.
// 저장된 행과 지금 시각(nowMs)을 받아 계약 모양으로 옮기는 계산만 하고, 상태의 기한 판정은 displayStatus·nextDueAtOf가 맡는다.
import type { AccessFindingRecord, AccessReviewRecord, AccessReviewSummary } from '../domain/access-review.js';
import type { ComplianceDocumentRecord } from '../domain/compliance-document.js';
import { displayStatus, type DataRequestDecisionRecord, type DataRequestFileSource, type DataRequestRecord, type ProvisionLedgerRecord } from '../domain/data-request.js';
import { nextDueAtOf, type IncidentFilingRecord, type IncidentRecord } from '../domain/incident.js';

export const isoOf = (ms: number): string => new Date(ms).toISOString();
export const isoOrNull = (ms: number | undefined): string | null => (ms === undefined ? null : new Date(ms).toISOString());

export interface ComplianceDocumentView {
  readonly documentId: string;
  readonly kind: ComplianceDocumentRecord['kind'];
  readonly mediaType: ComplianceDocumentRecord['mediaType'];
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly scanStatus: ComplianceDocumentRecord['scanStatus'];
  readonly uploadedAt: string;
}

export function documentView(d: ComplianceDocumentRecord): ComplianceDocumentView {
  return {
    documentId: d.documentId,
    kind: d.kind,
    mediaType: d.mediaType,
    sizeBytes: d.sizeBytes,
    sha256: d.sha256,
    scanStatus: d.scanStatus,
    uploadedAt: isoOf(d.uploadedAtMs),
  };
}

export interface DataRequestSummaryView {
  readonly view: 'SUMMARY';
  readonly requestId: string;
  readonly requester: DataRequestRecord['requester'];
  readonly agencyName: string;
  readonly kind: DataRequestRecord['kind'];
  readonly dueAt: string;
  readonly status: DataRequestRecord['status'];
}

export interface DataRequestFullView extends Omit<DataRequestSummaryView, 'view'> {
  readonly view: 'FULL';
  readonly receivedAt: string;
  readonly legalBasis: string;
  readonly purpose: string;
  readonly subjects: readonly DataRequestRecord['subjects'][number][];
  readonly dataItems: readonly DataRequestRecord['dataItems'][number][];
  readonly periodFrom: string | null;
  readonly periodTo: string | null;
  readonly refusalReason: string | null;
  readonly emergency: {
    readonly basis: NonNullable<DataRequestRecord['emergency']>['basis'];
    readonly letterChecked: boolean;
    readonly identityChecked: boolean;
    readonly warrantReceived: boolean;
    readonly disposalDemandedAt: string | null;
    readonly disposalNote: string | null;
  } | null;
  readonly documents: readonly ComplianceDocumentView[];
  readonly checklist: DataRequestRecord['checklist'];
  readonly note: string;
  readonly extraction: {
    readonly dataItems: readonly string[];
    readonly periodFrom: string | null;
    readonly periodTo: string | null;
    readonly rowCounts?: Readonly<Record<string, number>>;
    readonly reason: string;
    readonly requestedAt: string;
    readonly requesterRole: 'operator' | 'commander';
    /** 읽는 사람이 이 추출을 요청했는가. 본인은 승인·거부할 수 없다 */
    readonly requestedBySelf?: boolean;
    readonly approvalExpiresAt: string;
    readonly fileSource?: DataRequestFileSource;
  } | null;
  readonly decisions: readonly {
    readonly decision: DataRequestDecisionRecord['decision'];
    readonly deciderRole: 'commander' | 'system';
    readonly reason: string | null;
    readonly decidedAt: string;
  }[];
  readonly submission: {
    readonly submittedAt: string;
    readonly recipient: string;
    readonly channel: string;
    readonly fileSha256: string;
  } | null;
  readonly retainUntil?: string;
}

export function dataRequestSummaryView(r: DataRequestRecord, nowMs: number): DataRequestSummaryView {
  return {
    view: 'SUMMARY',
    requestId: r.requestId,
    requester: r.requester,
    agencyName: r.agencyName,
    kind: r.kind,
    dueAt: isoOf(r.dueAtMs),
    status: displayStatus(r, nowMs),
  };
}

/**
 * 자료 요청 상세. 상태는 저장된 status를 그대로 쓰지 않고 지금 시각으로 다시 표시한다(승인 대기 만료는 RECEIVED).
 * 제출 기록(submission)은 제출 대장이 있을 때만 채우고, 판정자 역할은 deciderId가 있는지로 가른다(시스템 판정은 ID가 없다).
 */
export function dataRequestFullView(
  r: DataRequestRecord,
  o: {
    readonly nowMs: number;
    readonly documents: readonly ComplianceDocumentRecord[];
    readonly decisions: readonly DataRequestDecisionRecord[];
    readonly ledger?: ProvisionLedgerRecord;
    readonly viewerId?: string;
  },
): DataRequestFullView {
  const x = r.extraction;
  const ledger = o.ledger;
  return {
    view: 'FULL',
    requestId: r.requestId,
    requester: r.requester,
    agencyName: r.agencyName,
    kind: r.kind,
    dueAt: isoOf(r.dueAtMs),
    status: displayStatus(r, o.nowMs),
    receivedAt: isoOf(r.receivedAtMs),
    legalBasis: r.legalBasis,
    purpose: r.purpose,
    subjects: r.subjects,
    dataItems: r.dataItems,
    periodFrom: isoOrNull(r.periodFromMs),
    periodTo: isoOrNull(r.periodToMs),
    refusalReason: r.refusalReason ?? null,
    emergency: r.emergency
      ? {
          basis: r.emergency.basis,
          letterChecked: r.emergency.letterChecked,
          identityChecked: r.emergency.identityChecked,
          warrantReceived: o.documents.some((d) => d.kind === 'COURT_WARRANT'),
          disposalDemandedAt: isoOrNull(r.emergency.disposalDemandedAtMs),
          disposalNote: r.emergency.disposalNote ?? null,
        }
      : null,
    documents: o.documents.map(documentView),
    checklist: r.checklist,
    note: r.note,
    extraction: x
      ? {
          dataItems: x.dataItems,
          periodFrom: isoOrNull(x.periodFromMs),
          periodTo: isoOrNull(x.periodToMs),
          ...(x.rowCounts ? { rowCounts: x.rowCounts } : {}),
          reason: x.reason,
          requestedAt: isoOf(x.requestedAtMs),
          requesterRole: x.requesterRole,
          ...(o.viewerId !== undefined ? { requestedBySelf: x.requestedBy === o.viewerId } : {}),
          approvalExpiresAt: isoOf(x.approvalExpiresAtMs),
          ...(x.fileSource ? { fileSource: x.fileSource } : {}),
        }
      : null,
    decisions: o.decisions.map((d) => ({
      decision: d.decision,
      deciderRole: d.deciderId ? 'commander' : 'system',
      reason: d.reason ?? null,
      decidedAt: isoOf(d.decidedAtMs),
    })),
    submission: ledger
      ? {
          submittedAt: isoOf(ledger.submittedAtMs),
          recipient: ledger.recipient,
          channel: ledger.channel,
          fileSha256: Buffer.from(ledger.fileSha256).toString('hex'),
        }
      : null,
    ...(r.retainUntilMs !== undefined ? { retainUntil: isoOf(r.retainUntilMs) } : {}),
  };
}

export interface IncidentSummaryView {
  readonly view: 'SUMMARY';
  readonly incidentId: string;
  readonly kind: IncidentRecord['kind'];
  readonly status: IncidentRecord['status'];
  readonly nextDueAt: string | null;
}

export interface IncidentFullView extends Omit<IncidentSummaryView, 'view'> {
  readonly view: 'FULL';
  readonly awareAt: string;
  readonly affectedCount: number | null;
  readonly sensitiveOrUnique: boolean;
  readonly externalAccess: boolean;
  readonly summary: string;
  readonly outageStartedAt: string | null;
  readonly outageEndedAt: string | null;
  readonly decidedAt: string | null;
  readonly decision: IncidentRecord['decision'] | null;
  readonly decisionReason: string | null;
  /** 판단한 commander의 관리 계정 ID */
  readonly decidedBy: string | null;
  readonly duties: readonly { readonly duty: string; readonly dueAt: string | null; readonly doneAt: string | null }[];
  readonly filings: readonly { readonly duty: string; readonly channel: string; readonly doneAt: string; readonly summary: string }[];
}

export function incidentSummaryView(r: IncidentRecord, filings: readonly IncidentFilingRecord[]): IncidentSummaryView {
  return {
    view: 'SUMMARY',
    incidentId: r.incidentId,
    kind: r.kind,
    status: r.status,
    nextDueAt: isoOrNull(nextDueAtOf(r, filings) ?? undefined),
  };
}

/**
 * 사고 상세. 신고 의무별 완료 시각은 그 의무의 신고 기록 가운데 가장 늦은 시각이다(재신고가 있으면 마지막 것).
 * 기록이 없으면 null이라 화면이 '아직'과 '했음'을 구분한다.
 */
export function incidentFullView(r: IncidentRecord, filings: readonly IncidentFilingRecord[]): IncidentFullView {
  const doneAtOf = (duty: string): string | null => {
    const rows = filings.filter((f) => f.duty === duty);
    if (rows.length === 0) return null;
    return isoOf(Math.max(...rows.map((f) => f.doneAtMs)));
  };
  return {
    view: 'FULL',
    incidentId: r.incidentId,
    kind: r.kind,
    status: r.status,
    nextDueAt: isoOrNull(nextDueAtOf(r, filings) ?? undefined),
    awareAt: isoOf(r.awareAtMs),
    affectedCount: r.affectedCount ?? null,
    sensitiveOrUnique: r.sensitiveOrUnique,
    externalAccess: r.externalAccess,
    summary: r.summary,
    outageStartedAt: isoOrNull(r.outageStartedAtMs),
    outageEndedAt: isoOrNull(r.outageEndedAtMs),
    decidedAt: isoOrNull(r.decidedAtMs),
    decision: r.decision ?? null,
    decisionReason: r.decisionReason ?? null,
    decidedBy: r.decidedBy ?? null,
    duties: r.duties.map((d) => ({ duty: d.duty, dueAt: isoOrNull(d.dueAtMs ?? undefined), doneAt: doneAtOf(d.duty) })),
    filings: filings.map((f) => ({ duty: f.duty, channel: f.channel, doneAt: isoOf(f.doneAtMs), summary: f.summary })),
  };
}

export interface AccessFindingView {
  readonly findingId: string;
  readonly reviewId: string;
  readonly rule: string;
  readonly subjectAccountId: string;
  readonly detectedAt: string;
  readonly reason: string | null;
  readonly action: string | null;
  readonly selfReviewDemo: boolean;
  readonly closedAt: string | null;
}

export function accessFindingView(f: AccessFindingRecord): AccessFindingView {
  return {
    findingId: f.findingId,
    reviewId: f.reviewId,
    rule: f.rule,
    subjectAccountId: f.subjectAccountId,
    detectedAt: isoOf(f.detectedAtMs),
    reason: f.reason ?? null,
    action: f.action ?? null,
    selfReviewDemo: f.selfReviewDemo,
    closedAt: isoOrNull(f.closedAtMs),
  };
}

export interface AccessReviewView {
  readonly reviewId: string;
  readonly period: string;
  readonly windowFrom: string;
  readonly windowTo: string;
  readonly dueAt: string;
  readonly completedAt: string | null;
  readonly findings: readonly AccessFindingView[];
}

export function accessReviewView(r: AccessReviewRecord, findings: readonly AccessFindingRecord[]): AccessReviewView {
  return {
    reviewId: r.reviewId,
    period: r.period,
    windowFrom: isoOf(r.windowFromMs),
    windowTo: isoOf(r.windowToMs),
    dueAt: isoOf(r.dueAtMs),
    completedAt: isoOrNull(r.completedAtMs),
    findings: findings.map(accessFindingView),
  };
}

/** 점검 보고 요약 응답(openapi AccessReviewSummary, C-T60). 원문(사유·대상 계정·종결한 사람)은 없다 */
export interface AccessReviewSummaryView {
  readonly reviewId: string;
  readonly period: string;
  readonly windowFrom: string;
  readonly windowTo: string;
  readonly dueAt: string;
  readonly completedAt: string | null;
  readonly asOf: string;
  readonly demo: boolean;
  readonly counts: AccessReviewSummary['counts'];
  readonly byRule: AccessReviewSummary['byRule'];
  readonly byAction: AccessReviewSummary['byAction'];
  readonly openFindings: readonly { readonly findingId: string; readonly rule: string; readonly detectedAt: string }[];
}

export function accessReviewSummaryView(r: AccessReviewRecord, s: AccessReviewSummary, demo: boolean): AccessReviewSummaryView {
  return {
    reviewId: r.reviewId,
    period: r.period,
    windowFrom: isoOf(r.windowFromMs),
    windowTo: isoOf(r.windowToMs),
    dueAt: isoOf(r.dueAtMs),
    completedAt: isoOrNull(r.completedAtMs),
    asOf: isoOf(s.asOfMs),
    demo,
    counts: { ...s.counts },
    byRule: s.byRule.map((x) => ({ rule: x.rule, total: x.total, open: x.open })),
    byAction: s.byAction.map((x) => ({ action: x.action, count: x.count })),
    openFindings: s.openFindings.map((f) => ({ findingId: f.findingId, rule: f.rule, detectedAt: isoOf(f.detectedAtMs) })),
  };
}
