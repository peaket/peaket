// 법정 자료 요청 한 건의 순수 규칙(F-07-11, FR-034, POL-025, control-tower §9 P1~P8).
// 점검표·상태 전이·승인 만료·보존 기간·역할별 보이는 칸을 정한다. 저장소·HTTP와 분리한다.
import { normalizeNoticeText } from './compliance-notice.js';

export const DATA_REQUEST_REQUESTERS = ['AGENCY', 'POLICE'] as const;
export const DATA_REQUEST_KINDS = ['REPORT', 'CDR', 'SUBSCRIBER'] as const;
export const DATA_REQUEST_STATUSES = ['RECEIVED', 'REFUSED', 'PENDING_APPROVAL', 'APPROVED', 'EXTRACTED', 'SUBMITTED'] as const;
export const DATA_REQUEST_DECISIONS = ['APPROVED', 'REJECTED_REVISE', 'REJECTED_DECLINE', 'EXPIRED'] as const;
export const DATA_ITEM_KINDS = ['BOOKINGS', 'BUYER_INFO', 'ACCESS_LOGS', 'POSTS', 'SUBSCRIBER_INFO'] as const;
export const DATA_REQUEST_SUBJECT_KINDS = ['ACCOUNT_ID', 'ORDER_NUMBER', 'PHONE', 'EMAIL'] as const;
/** 제출 파일을 만드는 길(ADR-0620). EVIDENCE_BUNDLE은 부정 예매 조사의 증거 묶음 내보내기가 파일을 붙인다 */
export const DATA_REQUEST_FILE_SOURCES = ['EXTRACTION', 'EVIDENCE_BUNDLE'] as const;
export type DataRequestFileSource = (typeof DATA_REQUEST_FILE_SOURCES)[number];
/** 증거 묶음으로 채울 수 있는 항목. 조사 저장소에는 성명·연락처·결제 정보가 없다 */
export const EVIDENCE_DATA_ITEMS: ReadonlySet<string> = new Set(['BOOKINGS', 'ACCESS_LOGS', 'POSTS']);
export const DATA_REQUEST_REJECTION_OUTCOMES = ['REVISE', 'DECLINE'] as const;

export type DataRequestRequester = (typeof DATA_REQUEST_REQUESTERS)[number];
export type DataRequestKind = (typeof DATA_REQUEST_KINDS)[number];
export type DataRequestStatus = (typeof DATA_REQUEST_STATUSES)[number];
export type DataRequestDecision = (typeof DATA_REQUEST_DECISIONS)[number];
export type DataItemKind = (typeof DATA_ITEM_KINDS)[number];
export type DataRequestSubjectKind = (typeof DATA_REQUEST_SUBJECT_KINDS)[number];
export type DataRequestRejectionOutcome = (typeof DATA_REQUEST_REJECTION_OUTCOMES)[number];

export interface DataRequestSubject {
  readonly kind: DataRequestSubjectKind;
  readonly value: string;
}

export interface DataRequestChecklist {
  readonly legalBasisChecked: boolean;
  readonly purposeChecked: boolean;
  readonly scopeChecked: boolean;
  readonly dueChecked: boolean;
  readonly courtWarrantAttached: boolean;
}

/** 법원 허가를 미리 받지 못한 긴급 통신사실확인 요청(통신비밀보호법 §13④ 단서, POL-025, ADR-0549) */
export const DATA_REQUEST_EMERGENCY_BASES = ['LIFE_THREAT', 'OTHER'] as const;
export interface DataRequestEmergencyInput {
  /** LIFE_THREAT는 사람의 생명·신체에 급박한 위험(같은 법 시행령 §41①), OTHER는 commander가 건마다 판단한다 */
  readonly basis: (typeof DATA_REQUEST_EMERGENCY_BASES)[number];
  /** 긴급 요청서 표지 사본을 받았다 */
  readonly letterChecked: boolean;
  /** 요청한 사람이 검사나 사법경찰관인지 신분 증표로 확인했다 */
  readonly identityChecked: boolean;
}
export interface DataRequestEmergency extends DataRequestEmergencyInput {
  /** 허가서가 오지 않아 기관에 폐기를 요구한 기록 */
  readonly disposalDemandedAtMs?: number;
  readonly disposalNote?: string;
}

/** 승인 대기 중인 추출 요청의 범위. 대상자는 요청서 그대로이고 더할 수 없다 */
export interface DataRequestExtraction {
  readonly dataItems: readonly DataItemKind[];
  readonly periodFromMs?: number;
  readonly periodToMs?: number;
  /** 항목별로 뽑힐 행 수(센 값). 셈 원천이 없으면 뺀다 */
  readonly rowCounts?: Readonly<Record<string, number>>;
  readonly reason: string;
  readonly requestedAtMs: number;
  readonly requestedBy: string;
  readonly requesterRole: 'operator' | 'commander';
  /** 요청 뒤 24시간 [가정]과 제출 기한 가운데 이른 때 */
  readonly approvalExpiresAtMs: number;
  /** 승인할 때 commander가 고른다. 승인 전과 이 칸이 생기기 전에 승인한 건에는 없고, 없으면 EXTRACTION과 같다 */
  readonly fileSource?: DataRequestFileSource;
}

/** 증거 묶음이 파일을 붙이기를 기다리는 요청인가. 자동 추출과 그 경보는 이런 요청을 건드리지 않는다 */
export const awaitsEvidenceBundle = (r: Pick<DataRequestRecord, 'status' | 'extraction'>): boolean => r.status === 'APPROVED' && r.extraction?.fileSource === 'EVIDENCE_BUNDLE';

export interface DataRequestRecord {
  readonly requestId: string;
  /** 등록한 관리 계정 ID. (requestedBy, idempotencyKey)가 멱등 범위다 */
  readonly requestedBy: string;
  readonly idempotencyKey: string;
  /** 같은 키의 다른 본문을 가려내는 SHA-256(hex). 공개하지 않는다 */
  readonly requestHash: string;
  readonly requester: DataRequestRequester;
  readonly agencyName: string;
  readonly kind: DataRequestKind;
  readonly receivedAtMs: number;
  readonly dueAtMs: number;
  readonly legalBasis: string;
  readonly purpose: string;
  readonly subjects: readonly DataRequestSubject[];
  readonly dataItems: readonly DataItemKind[];
  readonly periodFromMs?: number;
  readonly periodToMs?: number;
  readonly checklist: DataRequestChecklist;
  readonly emergency?: DataRequestEmergency;
  readonly note: string;
  readonly status: DataRequestStatus;
  readonly refusalReason?: string;
  readonly extraction?: DataRequestExtraction;
  /** 승인 뒤 만든 제출 파일의 SHA-256. 제출 기록의 값과 같아야 한다 */
  readonly submissionSha256?: Uint8Array;
  readonly submittedAtMs?: number;
  /** 제출을 기록하면 제공한 날부터 다시 센다(CDR 7년, SUBSCRIBER 1년) */
  readonly retainUntilMs?: number;
  readonly version: number;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface DataRequestDecisionRecord {
  readonly decisionId: string;
  readonly requestId: string;
  /** 추출을 요청한 관리 계정. 만료처럼 요청자가 없으면 비운다 */
  readonly requesterId?: string;
  /** 결정한 commander. 만료는 비운다(행위자 SYSTEM) */
  readonly deciderId?: string;
  readonly decision: DataRequestDecision;
  readonly reason?: string;
  readonly decidedAtMs: number;
}

export interface ProvisionLedgerRecord {
  readonly ledgerId: string;
  readonly requestId: string;
  readonly submittedAtMs: number;
  readonly recipient: string;
  readonly channel: string;
  readonly fileSha256: Uint8Array;
  readonly retainUntilMs?: number;
  readonly createdAtMs: number;
}

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;
/** 달력으로 n년 뒤(UTC, 2월 29일이면 3월 1일). 365일로 세면 윤년만큼 법정 기한보다 일찍 지운다. 접속기록(accessLogRetainUntil)과 같은 셈이다 */
const yearsAfter = (fromMs: number, years: number): number => {
  const d = new Date(fromMs);
  return Date.UTC(d.getUTCFullYear() + years, d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds());
};
/** 승인 대기 창 24시간 [가정](제출 기한이 더 이르면 그쪽이 먼저다) */
export const DATA_REQUEST_APPROVAL_WINDOW_MS = DAY_MS;
/** 목적·메모·사유 글자 수 상한(0047 DB CHECK와 같다) */
export const DATA_REQUEST_TEXT_MAX = 2_000;
/** 법적 근거 글자 수 상한 */
export const DATA_REQUEST_LEGAL_BASIS_MAX = 500;

/** 승인 대기는 요청 뒤 24시간 [가정]과 제출 기한 가운데 이른 때에 만료된다(control-tower §9 P5) */
export function approvalExpiresAtOf(requestedAtMs: number, dueAtMs: number): number {
  return Math.min(requestedAtMs + DATA_REQUEST_APPROVAL_WINDOW_MS, dueAtMs);
}

/** 제공 대장 보존 끝. 통신사실확인자료 7년, 통신이용자정보 1년. 신고기관 자료(REPORT)는 여기에 적지 않고, 지우는 정비가 처리한 때부터 3년으로 센다(ADR-0579) */
export function retainUntilOf(kind: DataRequestKind, fromMs: number): number | undefined {
  if (kind === 'CDR') return yearsAfter(fromMs, 7);
  if (kind === 'SUBSCRIBER') return yearsAfter(fromMs, 1);
  return undefined;
}

/**
 * 신고기관이 공연법 §4의3으로 요청한 자료만 영장·법원 허가서 없이 낸다. 통신이용자정보의 임의 제공(전기통신사업법 §83③)은
 * PEAKET이 전기통신사업자인지 확인하기 전에는 하지 않는다(POL-025, 2026-12-24)
 */
export function warrantRequired(kind: DataRequestKind, requester: DataRequestRequester): boolean {
  return !(kind === 'REPORT' && requester === 'AGENCY');
}

/** 앞의 네 점검이 모두 참이어야 하고, 신고기관의 공연법 요청이 아니면 영장·법원 허가서도 첨부돼야 접수한다(control-tower §9 P1·P2) */
export function checklistFailures(
  checklist: DataRequestChecklist,
  kind: DataRequestKind,
  requester: DataRequestRequester,
  o: { readonly emergency?: DataRequestEmergencyInput; readonly emergencyOpen?: boolean } = {},
): string[] {
  const failures: string[] = [];
  if (!checklist.legalBasisChecked) failures.push('legalBasisChecked');
  if (!checklist.purposeChecked) failures.push('purposeChecked');
  if (!checklist.scopeChecked) failures.push('scopeChecked');
  if (!checklist.dueChecked) failures.push('dueChecked');
  if (o.emergency) {
    if (o.emergencyOpen !== true) failures.push('emergencyClosed');
    if (kind !== 'CDR' || checklist.courtWarrantAttached) failures.push('emergencyNotApplicable');
    // 긴급 요청을 할 수 있는 자는 검사와 사법경찰관 같은 수사기관뿐이다(통신비밀보호법 §13①). 신고기관은 할 수 없다
    if (requester !== 'POLICE') failures.push('emergencyRequesterNotInvestigator');
    if (!o.emergency.letterChecked) failures.push('emergencyLetterChecked');
    if (!o.emergency.identityChecked) failures.push('emergencyIdentityChecked');
  } else if (warrantRequired(kind, requester) && !checklist.courtWarrantAttached) failures.push('courtWarrantAttached');
  return failures;
}

/** 영장 조문을 고쳐 적으라는 실패 항목. 형사소송법 제215조 제1항은 2026-08-04에 지워졌다(control-tower §9 점검표 ①, ADR-0173 결정 6) */
export const WARRANT_ARTICLE_FAILURE = 'legalBasisWarrantArticle(영장은 형사소송법 제215조 제2항으로 고쳐 적습니다)';
/** 사실조회·수사협조 공문만으로는 내지 않는다(control-tower §9 점검표 ①) */
export const COOPERATION_LETTER_FAILURE = 'legalBasisCooperationLetterOnly(사실조회·수사협조 공문만으로는 내지 않습니다)';

/** 요청서에 적힌 법적 근거 글에서 기계가 가릴 수 있는 두 가지만 본다. 근거가 정당한지는 운영자의 점검(legalBasisChecked) 몫이다 */
export function legalBasisFailures(legalBasis: string): string[] {
  const failures: string[] = [];
  const cooperationLetter = /수사\s*협조|사실\s*조회/.test(legalBasis);
  const citesArticle = /제?\s*\d+\s*조/.test(legalBasis);
  if (cooperationLetter && !citesArticle) failures.push(COOPERATION_LETTER_FAILURE);
  if (/215\s*조\s*제?\s*1\s*항/.test(legalBasis)) failures.push(WARRANT_ARTICLE_FAILURE);
  return failures;
}

export function isDataRequestFullView(role: string | undefined): boolean {
  return role === 'operator' || role === 'commander';
}

export function isDataRequestReadRole(role: string | undefined): boolean {
  return isDataRequestFullView(role) || role === 'cs_agent' || role === 'cs_lead';
}

/** 본문·사유의 제어·양방향 제어 문자를 지운다(ASVS 1.3.3) */
export function cleanDataRequestText(raw: string): string {
  return normalizeNoticeText(raw).trim();
}

export function cleanSubject(subject: DataRequestSubject): DataRequestSubject {
  return { kind: subject.kind, value: cleanDataRequestText(subject.value) };
}

/** 추출 범위가 요청서 안인가. 밖이면 까닭을 돌려준다(422) */
export function extractionOutsideScope(
  request: Pick<DataRequestRecord, 'dataItems' | 'periodFromMs' | 'periodToMs'>,
  input: { readonly dataItems: readonly DataItemKind[]; readonly periodFromMs?: number; readonly periodToMs?: number },
): string | undefined {
  const outsideItem = input.dataItems.find((i) => !request.dataItems.includes(i));
  if (outsideItem) return `요청서에 없는 자료 항목입니다: ${outsideItem}`;
  if (request.periodFromMs !== undefined && input.periodFromMs !== undefined && input.periodFromMs < request.periodFromMs) {
    return '추출 기간이 요청서 기간보다 앞섭니다';
  }
  if (request.periodToMs !== undefined && input.periodToMs !== undefined && input.periodToMs > request.periodToMs) {
    return '추출 기간이 요청서 기간보다 뒤입니다';
  }
  if (input.periodFromMs !== undefined && input.periodToMs !== undefined && input.periodFromMs > input.periodToMs) {
    return '추출 기간의 시작이 끝보다 늦습니다';
  }
  return undefined;
}

/** 승인 대기 만료를 화면·목록에 보일 상태로 바꾼다(저장은 상세·쓰기에서 한다) */
export function displayStatus(request: DataRequestRecord, nowMs: number): DataRequestStatus {
  if (request.status === 'PENDING_APPROVAL' && request.extraction !== undefined && nowMs >= request.extraction.approvalExpiresAtMs) return 'RECEIVED';
  return request.status;
}
