// SCR-032 법정 조치 모델(F-03-7).
// 정본: docs/features/control-tower.md §9(점검표·자료 요청 P1~P8·의무별 기한·접속기록 점검),
// docs/design/d5-screen-blueprint.md §7.5(화면 글·상태), openapi ComplianceNotice·DataRequest·SecurityIncident.
import type { ReauthAct } from '@/features/admin-reauth/api';
import { kstDateTime, kstExact } from '@/shared/lib/kst';

export type ComplianceRole = 'viewer' | 'operator' | 'commander' | 'cs_agent' | 'cs_lead' | (string & {});
export type ComplianceLayout = 'phone' | 'tablet' | 'desktop';
export type ComplianceTab = 'requests' | 'incidents' | 'access-reviews' | 'holds';

const HOUR = 60 * 60_000;

export const TABS: readonly { key: ComplianceTab; label: string }[] = [
  { key: 'requests', label: '통보·자료 요청' },
  { key: 'incidents', label: '보안 사고' },
  { key: 'access-reviews', label: '접속기록 점검' },
  { key: 'holds', label: '보전 표시' },
];

export function tabFromParam(value: string | null): ComplianceTab {
  return value === 'incidents' || value === 'access-reviews' || value === 'holds' ? value : 'requests';
}

/** 탭마다 읽을 수 있는 역할(서버 @Roles와 같다). 모르는 역할은 viewer로 본다 */
const TAB_ROLES: Readonly<Record<ComplianceTab, readonly string[]>> = {
  requests: ['operator', 'commander', 'cs_agent', 'cs_lead'],
  incidents: ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'],
  'access-reviews': ['commander'],
  holds: ['operator', 'commander', 'cs_agent', 'cs_lead'],
};
export const canReadTab = (tab: ComplianceTab, role: string): boolean => TAB_ROLES[tab].includes(role);
export const visibleTabs = (role: string) => TABS.filter(({ key }) => canReadTab(key, role));

/** 주소에 탭이 없으면 그 역할이 볼 수 있는 첫 탭을 연다. 주소에 적힌 탭은 못 보더라도 바꾸지 않고 까닭을 보인다 */
export function openedTab(param: string | null, role: string): ComplianceTab {
  return param === null ? (visibleTabs(role)[0]?.key ?? 'incidents') : tabFromParam(param);
}
export function tabHref(tab: ComplianceTab): string {
  return `/compliance?tab=${tab}`;
}

export type Tone = 'ok' | 'warn' | 'danger' | 'overdue' | 'none';

export function deadlineView(dueAt: string | null | undefined, nowMs: number): { remainingMs: number; tone: Tone; text: string } {
  if (!dueAt) return { remainingMs: 0, tone: 'none', text: '기한 없음' };
  const due = Date.parse(dueAt);
  if (!Number.isFinite(due)) return { remainingMs: 0, tone: 'none', text: '기한 없음' };
  const remainingMs = due - nowMs;
  if (remainingMs < 0) return { remainingMs, tone: 'overdue', text: '기한이 지났습니다' };
  const hours = Math.floor(remainingMs / HOUR);
  const minutes = Math.floor((remainingMs % HOUR) / 60_000);
  const text = `남은 시간 ${hours}시간 ${minutes}분`;
  const tone: Tone = remainingMs <= 2 * HOUR ? 'danger' : remainingMs <= 6 * HOUR ? 'warn' : 'ok';
  return { remainingMs, tone, text };
}

export function listViewOf(payload: unknown): 'FULL' | 'SUMMARY' | 'UNKNOWN' {
  const v = (payload as { view?: unknown } | null)?.view;
  return v === 'FULL' || v === 'SUMMARY' ? v : 'UNKNOWN';
}

/** 응답 `view`가 SUMMARY면 d5 §7.5의 건 요약 칸만 그린다(ASVS 8.1.2) */
export function visibleFields(payload: Record<string, unknown>): string[] {
  const view = listViewOf(payload);
  if ('noticeId' in payload) {
    return view === 'SUMMARY'
      ? ['noticeId', 'requester', 'agencyName', 'dueAt', 'status']
      : ['view', 'noticeId', 'requester', 'agencyName', 'dueAt', 'status', 'receivedAt', 'deadline', 'reviewIds', 'summary', 'documents', 'takenDownAt', 'withdrawnAt'];
  }
  if ('requestId' in payload) {
    return view === 'SUMMARY'
      ? ['requestId', 'requester', 'agencyName', 'kind', 'dueAt', 'status']
      : ['view', 'requestId', 'requester', 'agencyName', 'kind', 'dueAt', 'status', 'receivedAt', 'legalBasis', 'purpose', 'subjects', 'dataItems', 'periodFrom', 'periodTo', 'refusalReason', 'documents', 'extraction', 'decisions', 'submission', 'retainUntil'];
  }
  return Object.keys(payload);
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const isDate = (v: unknown): boolean => typeof v === 'string' && Number.isFinite(Date.parse(v));

export interface NoticeDraft {
  requester?: string;
  agencyName?: string;
  receivedAt?: string;
  deadline?: string;
  reviewIds?: string[];
  summary?: string;
}

export function validateNoticeDraft(d: NoticeDraft): string | null {
  if (d.requester !== 'AGENCY' && d.requester !== 'POLICE') return '통보한 기관 종류를 골라 주세요(신고기관·수사기관)';
  if (str(d.agencyName) === '') return '접수 기관 이름을 적어 주세요';
  if (!isDate(d.receivedAt)) return '공문 접수 시각을 골라 주세요';
  if (d.deadline !== 'H24' && d.deadline !== 'H10') return '처리 기한을 골라 주세요(24시간·10시간)';
  if (!Array.isArray(d.reviewIds) || d.reviewIds.length === 0) return '통보에 적힌 게시물 ID를 하나 이상 넣어 주세요';
  if ((d.summary ?? '').length > 2000) return '통보 요약은 2,000자까지입니다';
  return null;
}

export interface DataRequestDraft {
  requester?: string;
  agencyName?: string;
  kind?: string;
  receivedAt?: string;
  dueAt?: string;
  legalBasis?: string;
  purpose?: string;
  subjects?: { kind?: string; value?: string }[];
  dataItems?: string[];
  periodFrom?: string | null;
  periodTo?: string | null;
  checklist?: {
    legalBasisChecked?: boolean;
    purposeChecked?: boolean;
    scopeChecked?: boolean;
    dueChecked?: boolean;
    courtWarrantAttached?: boolean;
  };
  /** 허가서 없이 온 긴급 통신사실확인 요청(ADR-0549) */
  emergency?: { basis?: string; letterChecked?: boolean; identityChecked?: boolean };
}

export const DATA_ITEMS = ['BOOKINGS', 'BUYER_INFO', 'ACCESS_LOGS', 'POSTS', 'SUBSCRIBER_INFO'] as const;
export const DATA_ITEM_LABELS: Record<string, string> = {
  BOOKINGS: '예매 내역',
  BUYER_INFO: '구매자 정보',
  ACCESS_LOGS: '통신 접속기록',
  POSTS: '관련 게시물',
  SUBSCRIBER_INFO: '통신이용자정보',
};

/** 제출 파일을 만드는 길(openapi DataRequestApprovalCreate.fileSource, ADR-0620) */
export type FileSource = 'EXTRACTION' | 'EVIDENCE_BUNDLE';
const EVIDENCE_ITEMS: ReadonlySet<string> = new Set(['BOOKINGS', 'ACCESS_LOGS', 'POSTS']);

/** 증거 묶음으로 낼 수 있는 추출 요청인가. 조사 기록에는 성명·연락처·결제 정보가 없다(서버도 422로 막는다) */
export function canUseEvidenceBundle(dataItems: readonly string[]): boolean {
  return dataItems.length > 0 && dataItems.every((i) => EVIDENCE_ITEMS.has(i));
}

/** 승인됐고 증거 묶음이 파일을 붙이기를 기다리는 요청인가 */
export function awaitsEvidenceBundle(request: Record<string, unknown>): boolean {
  const extraction = request.extraction as { fileSource?: unknown } | null | undefined;
  return request.status === 'APPROVED' && extraction?.fileSource === 'EVIDENCE_BUNDLE';
}

export function validateDataRequestDraft(d: DataRequestDraft): string | null {
  if (d.requester !== 'AGENCY' && d.requester !== 'POLICE') return '요청 기관 종류를 골라 주세요';
  if (str(d.agencyName) === '') return '요청 기관 이름을 적어 주세요';
  if (d.kind !== 'REPORT' && d.kind !== 'CDR' && d.kind !== 'SUBSCRIBER') return '자료 종류를 골라 주세요';
  if (!isDate(d.receivedAt)) return '요청서 접수 시각을 골라 주세요';
  if (!isDate(d.dueAt)) return '제출 기한을 골라 주세요';
  if (str(d.legalBasis) === '') return '법적 근거를 적어 주세요';
  if (/215\s*조\s*제?\s*1\s*항/.test(str(d.legalBasis))) return '형사소송법 제215조 제1항은 지워진 조항입니다. 영장은 제215조 제2항으로 고쳐 적어 주세요';
  if (/수사\s*협조|사실\s*조회/.test(str(d.legalBasis)) && !/제?\s*\d+\s*조/.test(str(d.legalBasis))) return '사실조회·수사협조 공문만으로는 자료를 내지 않습니다';
  if (str(d.purpose) === '') return '요청 목적을 적어 주세요';
  if (!Array.isArray(d.subjects) || d.subjects.length === 0 || d.subjects.some((s) => str(s.value) === '')) return '대상자를 하나 이상 넣어 주세요';
  if (!Array.isArray(d.dataItems) || d.dataItems.length === 0) return '자료 항목을 하나 이상 골라 주세요';
  const c = d.checklist ?? {};
  if (!c.legalBasisChecked) return '법적 근거가 정당한지 확인해 주세요';
  if (!c.purposeChecked) return '요청 목적과 대상의 연관을 확인해 주세요';
  if (!c.scopeChecked) return '대상 범위가 요청 목적 안인지 확인해 주세요';
  if (!c.dueChecked) return '제출 기한이 적혀 있는지 확인해 주세요';
  // 신고기관의 공연법 요청만 영장 없이 낸다. 통신이용자정보의 임의 제공은 전기통신사업자 지위를 확인하기 전에는 하지 않는다(POL-025)
  if (d.emergency) {
    if (d.kind !== 'CDR' || c.courtWarrantAttached) return '긴급 요청은 허가서가 아직 없는 통신사실확인자료에만 씁니다';
    if (d.requester !== 'POLICE') return '긴급 요청은 검사나 사법경찰관 같은 수사기관만 할 수 있습니다';
    if (!d.emergency.letterChecked) return '긴급 요청서 표지 사본을 받았는지 확인해 주세요';
    if (!d.emergency.identityChecked) return '요청한 사람이 검사나 사법경찰관인지 신분 증표로 확인해 주세요';
  } else if (!(d.kind === 'REPORT' && d.requester === 'AGENCY') && !c.courtWarrantAttached) return '신고기관의 공연법 요청이 아니면 영장이나 법원 허가서가 첨부돼야 합니다';
  if (d.periodFrom && d.periodTo && Date.parse(d.periodFrom) > Date.parse(d.periodTo)) return '대상 기간의 시작이 끝보다 늦습니다';
  return null;
}

export interface ExtractionDraft {
  dataItems?: string[];
  periodFrom?: string | null;
  periodTo?: string | null;
  reason?: string;
}

export function validateExtractionDraft(d: ExtractionDraft, request: { dataItems?: readonly string[]; periodFrom?: string | null; periodTo?: string | null }): string | null {
  const allowed = new Set(request.dataItems ?? []);
  if (!Array.isArray(d.dataItems) || d.dataItems.length === 0) return '뽑을 자료 항목을 하나 이상 골라 주세요';
  if (d.dataItems.some((i) => !allowed.has(i))) return '요청서에 없는 항목은 고를 수 없습니다';
  if (d.periodFrom && request.periodFrom && Date.parse(d.periodFrom) < Date.parse(request.periodFrom)) return '요청서 기간 밖의 시작입니다';
  if (d.periodTo && request.periodTo && Date.parse(d.periodTo) > Date.parse(request.periodTo)) return '요청서 기간 밖의 끝입니다';
  if (d.periodFrom && d.periodTo && Date.parse(d.periodFrom) > Date.parse(d.periodTo)) return '뽑을 기간의 시작이 끝보다 늦습니다';
  if (str(d.reason) === '') return '이 범위가 꼭 필요한 이유를 사유로 적어 주세요';
  if ((d.reason ?? '').length > 2000) return '사유는 2,000자까지입니다';
  return null;
}

export interface SubmissionDraft {
  submittedAt?: string;
  recipient?: string;
  channel?: string;
  fileSha256?: string;
}

export function validateSubmissionDraft(d: SubmissionDraft, expectedSha: string): string | null {
  if (!isDate(d.submittedAt)) return '제출 일시를 골라 주세요';
  if (str(d.recipient) === '') return '받는 기관을 적어 주세요';
  if (str(d.channel) === '') return '낸 방법을 적어 주세요';
  if (!/^[0-9a-f]{64}$/.test(d.fileSha256 ?? '')) return 'SHA-256은 소문자 16진수 64자입니다';
  if (d.fileSha256 !== expectedSha) return '내려받은 제출 파일과 해시가 다릅니다. 승인된 파일을 다시 내려받아 주세요';
  return null;
}

export function validateIncidentDraft(d: { awareAt?: string; affectedCount?: number }): string | null {
  if (!isDate(d.awareAt)) return '인지 시각을 골라 주세요';
  if (d.affectedCount !== undefined && (!Number.isInteger(d.affectedCount) || d.affectedCount < 0)) return '대상 수는 0 이상의 정수로 적어 주세요. 모르면 비워 두세요';
  return null;
}

export function validateDeterminationDraft(d: { outcome?: string; reason?: string }): string | null {
  if (d.outcome !== 'APPLICABLE' && d.outcome !== 'UNDECIDED' && d.outcome !== 'NOT_APPLICABLE') return '판단을 골라 주세요(해당함·판단이 서지 않음·해당 없음)';
  if (str(d.reason) === '') return '판단 사유를 적어 주세요';
  if ((d.reason ?? '').length > 2000) return '사유는 2,000자까지입니다';
  return null;
}

export const DUTY_LABELS: Record<string, string> = {
  KISA_REPORT_24H: '침해사고 신고(24시간)',
  ADDITIONAL_24H: '추가 사실 신고(24시간)',
  USER_NOTICE: '이용자 통지',
  RELIEF_14D: '피해구제 조치(14일)',
  SUBJECT_NOTICE_72H: '정보주체 통지(72시간)',
  PIPC_REPORT_72H: '개인정보위 신고(72시간)',
  POSSIBILITY_NOTICE_72H: '유출 가능성 통지(72시간)',
  NOT_LEAKED_NOTICE: '미유출 확인 통지',
};

/** 모르는 의무 코드를 화면에 그대로 보이지 않는다 */
export const dutyLabel = (duty: string): string => DUTY_LABELS[duty] ?? '그 밖의 의무';

export const INCIDENT_KIND_LABELS: Readonly<Record<string, string>> = { INTRUSION: '침해사고', PERSONAL_DATA: '개인정보 유출', PERSONAL_DATA_POSSIBLE: '개인정보 유출 가능성' };
export const DETERMINATION_LABELS: Readonly<Record<string, string>> = { APPLICABLE: '해당함', UNDECIDED: '판단이 서지 않음', NOT_APPLICABLE: '해당 없음' };
export const DATA_KIND_LABELS: Readonly<Record<string, string>> = { REPORT: '신고기관 자료(공연법)', CDR: '통신사실확인자료', SUBSCRIBER: '통신이용자정보' };
export const REQUESTER_LABELS: Readonly<Record<string, string>> = { AGENCY: '신고기관', POLICE: '수사기관' };
export const SUBJECT_KIND_LABELS: Readonly<Record<string, string>> = { ACCOUNT_ID: '계정 ID', ORDER_NUMBER: '예매번호', PHONE: '휴대폰 번호', EMAIL: '이메일' };
/** 법적 요건 점검표의 칸(DataRequestCreate.checklist)과 화면 글 */
export const CHECKLIST_LABELS: Readonly<Record<string, string>> = {
  legalBasisChecked: '법적 근거가 정당하다',
  purposeChecked: '요청 목적과 대상이 이어져 있다',
  scopeChecked: '대상 범위가 목적 안이다',
  dueChecked: '제출 기한이 적혀 있다',
  courtWarrantAttached: '영장이나 법원 허가서를 첨부했다',
};

export function validateFilingDraft(d: { duty?: string; channel?: string; doneAt?: string; summary?: string }): string | null {
  if (!d.duty || !Object.hasOwn(DUTY_LABELS, d.duty)) return '수행한 의무를 골라 주세요';
  if (str(d.channel) === '') return '기관과 방법을 적어 주세요';
  if (!isDate(d.doneAt)) return '수행 시각을 골라 주세요';
  if (str(d.summary) === '') return '신고·통지 내용 요약을 적어 주세요';
  if ((d.summary ?? '').length > 2000) return '요약은 2,000자까지입니다';
  return null;
}

/** 서버 `AccessFindingView.rule`(openapi 점검 규칙) → 화면 글. 서버는 영문 상수만 준다 */
export const FINDING_RULE_LABELS: Record<string, string> = {
  REPEAT_DOWNLOAD: '반복 다운로드',
  BULK_DOWNLOAD: '대량 다운로드',
  OFF_HOURS: '근무 시간 밖',
  OUTSIDE_IP: '허용 IP 밖',
  OUT_OF_SCOPE: '권한 밖 조회',
  INV_CASE_VOLUME: '조사 사건 대량 조회',
  INV_EXPORT_VOLUME: '조사 내보내기 대량',
  MANUAL_REVIEW: '수동 검토',
};

export const FINDING_ACTIONS = ['NONE', 'REPORTED', 'RECALLED', 'DELETED', 'ACCESS_REVOKED', 'INCIDENT'] as const;
export const FINDING_ACTION_LABELS: Record<string, string> = {
  NONE: '조치 없음',
  REPORTED: '보고',
  RECALLED: '회수·파기 요청',
  DELETED: '삭제',
  ACCESS_REVOKED: '권한 회수',
  INCIDENT: '보안 사고로 등록',
};

export function validateFindingResolution(d: { reason?: string; action?: string }): string | null {
  if (str(d.reason) === '') return '확인한 사유(소명)를 적어 주세요';
  if (!d.action || !(FINDING_ACTIONS as readonly string[]).includes(d.action)) return '사후조치를 골라 주세요';
  return null;
}

/** 건 종류마다의 상태 이름(openapi ComplianceNotice·DataRequest·SecurityIncident status) */
const STATUS_LABELS = {
  notice: { OPEN: '처리 중', TAKEN_DOWN: '노출 차단', WITHDRAWN: '철회' },
  data: { RECEIVED: '접수', PENDING_APPROVAL: '승인 대기', APPROVED: '승인됨', EXTRACTED: '제출 파일 만듦', SUBMITTED: '제출 기록됨', REFUSED: '제공하지 않음' },
  incident: { OPEN: '진행 중', CLOSED: '종결' },
} as const;
/** 할 일이 남은 상태 */
const TODO_STATUSES = { notices: ['OPEN'], dataRequests: ['RECEIVED', 'PENDING_APPROVAL', 'APPROVED', 'EXTRACTED'] } as const;
/** 통보·자료 요청 탭이 처음 거르는 값. 서버는 처리가 끝난 건도 기한 순에 넣어, 거르지 않으면 오래전에 끝난 건이 맨 앞에 온다 */
export const TODO_FILTER = 'TODO';
export type ComplianceItemKind = keyof typeof STATUS_LABELS;

export function complianceStatusLabel(kind: ComplianceItemKind, status: string): string {
  return (STATUS_LABELS[kind] as Record<string, string>)[status] ?? (status ? '확인 필요' : '—');
}

/** 보안 사고의 상태 이름(d5 §7.5 '판단 기록 뒤'). 요약만 받는 역할의 응답에는 판단 칸이 없어 '진행 중'이다 */
export function incidentStatusLabel(incident: Record<string, unknown>): string {
  if (incident.status !== 'OPEN' || !('decidedAt' in incident)) return complianceStatusLabel('incident', str(incident.status));
  if (!incident.decidedAt) return '해당 판단 중';
  return incident.decision === 'NOT_APPLICABLE' ? '종결 대기' : '신고·통지 준비';
}

/** 통보·자료 요청 탭의 상태 고르기. 두 건의 상태 값이 달라 값 앞에 어느 목록인지(N 통보·D 자료 요청)를 붙인다 */
export const REQUEST_FILTER_GROUPS: readonly { label: string; options: readonly { value: string; label: string }[] }[] = [
  { label: '통보', options: Object.entries(STATUS_LABELS.notice).map(([k, label]) => ({ value: `N:${k}`, label })) },
  { label: '자료 요청', options: Object.entries(STATUS_LABELS.data).map(([k, label]) => ({ value: `D:${k}`, label })) },
];

/** 고른 상태 → 부를 목록과 보낼 상태. null이면 그 목록을 부르지 않고, 빈 배열이면 상태를 거르지 않는다 */
export function requestListPlan(filter: string): { notices: string[] | null; dataRequests: string[] | null } {
  if (filter === TODO_FILTER) return { notices: [...TODO_STATUSES.notices], dataRequests: [...TODO_STATUSES.dataRequests] };
  if (filter.startsWith('N:') && filter.slice(2) in STATUS_LABELS.notice) return { notices: [filter.slice(2)], dataRequests: null };
  if (filter.startsWith('D:') && filter.slice(2) in STATUS_LABELS.data) return { notices: null, dataRequests: [filter.slice(2)] };
  return { notices: [], dataRequests: [] };
}

/** 법정 조치 문서 종류 이름(openapi ComplianceDocument.kind 설명, ADR-0400 결정 5). 모르는 종류는 '문서' */
export const DOCUMENT_KIND_LABELS: Readonly<Record<string, string>> = {
  OFFICIAL_LETTER: '공문 원본',
  COURT_WARRANT: '법원 허가서',
  SUBMISSION_FILE: '제출 파일',
  TAKEDOWN_REPORT: '조치 결과서',
};
const SCAN_LABELS: Readonly<Record<string, string>> = { PENDING: '검사 중', CLEAN: '위협 없음', THREAT: '위협 발견' };

export interface DocumentRow {
  readonly documentId: string;
  readonly kind: string;
  readonly label: string;
  readonly scan: string;
  readonly uploadedAt: string;
  /** 위협이 없다고 나온 파일만 서버가 준다(그 밖은 409) */
  readonly isClean: boolean;
  readonly mediaType: string;
  readonly sizeBytes: number | null;
  readonly sha256: string;
}

/** 상세 `documents`(FULL만) → 화면 줄. ID 없는 줄은 내려받을 수 없어 버린다 */
export function documentRows(documents: unknown): DocumentRow[] {
  if (!Array.isArray(documents)) return [];
  return documents.flatMap((d): DocumentRow[] => {
    if (typeof d !== 'object' || d === null) return [];
    const v = d as Record<string, unknown>;
    const documentId = str(v.documentId);
    if (documentId === '') return [];
    const kind = str(v.kind);
    const scan = str(v.scanStatus);
    return [
      {
        documentId,
        kind,
        label: Object.hasOwn(DOCUMENT_KIND_LABELS, kind) ? DOCUMENT_KIND_LABELS[kind] : '문서',
        scan: Object.hasOwn(SCAN_LABELS, scan) ? SCAN_LABELS[scan] : '검사 결과 확인 필요',
        uploadedAt: str(v.uploadedAt),
        isClean: scan === 'CLEAN',
        mediaType: str(v.mediaType),
        sizeBytes: typeof v.sizeBytes === 'number' ? v.sizeBytes : null,
        sha256: str(v.sha256),
      },
    ];
  });
}

const PDF_MAX_BYTES = 20 * 1024 * 1024;
/** 보내기 전에 거를 수 있는 파일 문제. 첫 바이트가 PDF인지는 서버가 본다 */
export function originalFileIssue(file: { name: string; size: number }): string | null {
  if (!/\.pdf$/i.test(file.name)) return 'PDF만 받습니다. 확장자가 .pdf인 파일을 골라 주세요';
  return file.size > PDF_MAX_BYTES ? '파일이 너무 큽니다. PDF 한 파일 20MB까지 받습니다' : null;
}

export const COMPLIANCE_ACTIONS = ['register', 'upload', 'takedown', 'withdraw', 'extract', 'approve', 'switchToExtraction', 'reject', 'submit', 'determine', 'file', 'close', 'completeReview', 'resolveFinding', 'selfResolve', 'regenerateReport', 'viewEvidence'] as const;
export type ComplianceAction = (typeof COMPLIANCE_ACTIONS)[number];
export interface Availability {
  enabled: boolean;
  reason?: string;
}

const PHONE_WHY = '등록과 집행은 태블릿이나 데스크톱에서 합니다';
/** 요청자 본인 승인 막힘 까닭(d5 SCR-032). 미리 막힘과 서버 403(data-request-self-approval) 글이 같다 */
const SELF_APPROVAL_WHY = '요청한 분은 승인할 수 없습니다. 다른 commander가 승인합니다';

/** 화면 단추의 막힘. 권한의 정본은 서버이고 화면은 편의다(ASVS 8.3.1). 모든 동작 키를 돌려준다 */
export function actionAvailability(o: {
  role: ComplianceRole;
  tab: ComplianceTab;
  layout: ComplianceLayout;
  view: 'FULL' | 'SUMMARY' | 'UNKNOWN';
  detail?: Record<string, unknown> | null;
  demo?: boolean;
}): Record<ComplianceAction, Availability> {
  const phone = o.layout === 'phone';
  const writeRole = o.role === 'operator' || o.role === 'commander';
  const write = writeRole && !phone;
  const commander = o.role === 'commander' && !phone;
  const full = o.view === 'FULL';
  const detail = o.detail ?? {};
  const status = typeof detail.status === 'string' ? detail.status : '';
  const decidedAt = detail.decidedAt;
  const hasNoDuty = detail.decision === 'NOT_APPLICABLE';
  const canCloseDuties = hasNoDuty || !hasOpenDuty(detail);
  const self = detail.self === true;
  const requestedBySelf = (detail.extraction as { requestedBySelf?: unknown } | null | undefined)?.requestedBySelf === true;
  const blocked = (reason: string): Availability => ({ enabled: false, reason });
  const allowed: Availability = { enabled: true };

  const out: Record<ComplianceAction, Availability> = {
    register: write && o.tab !== 'access-reviews' ? allowed : blocked(phone ? PHONE_WHY : writeRole ? '이 탭에서는 등록할 수 없습니다' : '등록은 operator 이상만 할 수 있습니다'),
    upload: write && full && o.tab === 'requests' ? allowed : blocked(phone ? PHONE_WHY : '원본은 operator 이상이 올립니다'),
    takedown: write && full && o.tab === 'requests' && status === 'OPEN' ? allowed : blocked(phone ? PHONE_WHY : !full ? '건 요약만 보이는 역할은 집행할 수 없습니다' : '차단할 수 있는 상태가 아닙니다'),
    withdraw: write && full && o.tab === 'requests' && status === 'TAKEN_DOWN' ? allowed : blocked(phone ? PHONE_WHY : '차단한 통보만 철회로 복원할 수 있습니다'),
    extract: write && full && o.tab === 'requests' && status === 'RECEIVED' ? allowed : blocked(phone ? PHONE_WHY : !full ? '건 요약만 보이는 역할은 요청할 수 없습니다' : '접수 상태에서만 추출을 요청할 수 있습니다'),
    approve:
      commander && full && status === 'PENDING_APPROVAL' && !requestedBySelf
        ? allowed
        : blocked(
            requestedBySelf
              ? SELF_APPROVAL_WHY
              : phone
                ? PHONE_WHY
                : o.role !== 'commander'
                  ? '자료 추출 승인은 commander만 할 수 있습니다'
                  : '승인 대기 상태가 아닙니다',
          ),
    switchToExtraction:
      commander && full && awaitsEvidenceBundle(detail) && !requestedBySelf
        ? allowed
        : blocked(requestedBySelf ? SELF_APPROVAL_WHY : phone ? PHONE_WHY : o.role !== 'commander' ? '자동 추출로 바꾸기는 commander만 할 수 있습니다' : '증거 묶음을 기다리는 요청이 아닙니다'),
    reject:
      commander && full && status === 'PENDING_APPROVAL' && !requestedBySelf
        ? allowed
        : blocked(requestedBySelf ? '요청한 분은 거부할 수 없습니다. 다른 commander가 판단합니다' : '승인 대기 상태에서만 거부할 수 있습니다'),
    submit: write && full && o.tab === 'requests' && status === 'EXTRACTED' ? allowed : blocked(phone ? PHONE_WHY : '제출 파일이 만들어진 뒤에만 제출을 기록할 수 있습니다'),
    determine:
      commander && o.tab === 'incidents' && !decidedAt
        ? allowed
        : blocked(phone ? PHONE_WHY : o.role !== 'commander' ? '보안 사고 해당 판단은 commander만 할 수 있습니다' : decidedAt ? '판단은 한 번만 기록합니다. 고칠 일은 사후 검토에 적습니다' : '판단할 수 있는 상태가 아닙니다'),
    file:
      write && full && o.tab === 'incidents' && status === 'OPEN' && typeof decidedAt === 'string' && decidedAt !== '' && !hasNoDuty
        ? allowed
        : blocked(
            phone
              ? PHONE_WHY
              : !decidedAt
                ? 'commander가 해당 판단을 기록한 뒤에 신고·통지를 기록할 수 있습니다.'
                : hasNoDuty
                  ? '해당 없음으로 판단한 사고에는 신고·통지를 기록하지 않습니다.'
                  : status === 'CLOSED'
                    ? '종결한 사고에는 신고·통지를 더 기록할 수 없습니다.'
                    : '기록할 수 있는 상태가 아닙니다',
          ),
    close:
      write && o.tab === 'incidents' && status === 'OPEN' && typeof decidedAt === 'string' && decidedAt !== '' && canCloseDuties
        ? allowed
        : blocked(
            phone
              ? PHONE_WHY
              : status === 'CLOSED'
                ? '이미 종결한 사고입니다.'
                : typeof decidedAt !== 'string' || decidedAt === ''
                  ? '해당 판단을 기록하고 남은 신고·통지 의무를 모두 기록하면 닫을 수 있습니다.'
                  : '남은 신고·통지 의무를 모두 기록하면 닫을 수 있습니다.',
          ),
    completeReview:
      o.role === 'commander' && !phone && !detail.completedAt
        ? allowed
        : blocked(phone ? PHONE_WHY : o.role !== 'commander' ? '접속기록 정기 점검은 commander만 합니다' : '이미 완료한 점검입니다'),
    resolveFinding:
      o.role === 'commander' && !phone && !(self && !o.demo)
        ? allowed
        : blocked(phone ? PHONE_WHY : self && !o.demo ? '본인 접속기록은 다른 commander가 점검하고 종결합니다.' : '이상 건 종결은 commander만 합니다'),
    selfResolve: o.demo && o.role === 'commander' && !phone && self ? allowed : blocked(self && !o.demo ? '본인 접속기록은 다른 commander가 점검하고 종결합니다.' : '데모 환경의 본인 이상 건에만 쓸 수 있습니다'),
    // 조치 결과서 다시 만들기(openapi createOpsComplianceNoticeActionReport: operator·commander, OPEN 통보는 409, ADR-0400 결정 7). 이유 글은 [가정]
    regenerateReport:
      write && full && o.tab === 'requests' && (status === 'TAKEN_DOWN' || status === 'WITHDRAWN')
        ? allowed
        : blocked(phone ? PHONE_WHY : !writeRole ? '조치 결과서는 operator 이상이 다시 만듭니다' : !full ? '건 요약만 보이는 역할은 결과서를 만들 수 없습니다' : '노출을 차단한 뒤에 결과서를 만들 수 있습니다'),
    // 이상 건 근거 읽기(openapi getOpsComplianceAccessFindingEvidence: commander만, ADR-0405 결정 3). 조회라 휴대폰도 연다. 이유 글은 [가정]
    viewEvidence: o.role === 'commander' && o.tab === 'access-reviews' ? allowed : blocked('이상 건 근거는 commander만 봅니다'),
  };
  return out;
}

/** 기록해야 종결할 수 있는 의무가 남았는가. 기한이 없는 의무는 그 일이 생겼을 때만 기록하므로 막지 않는다(서버 requiredDuties와 같다) */
function hasOpenDuty(incident: Record<string, unknown>): boolean {
  const duties = Array.isArray(incident.duties) ? (incident.duties as { dueAt?: unknown; doneAt?: unknown }[]) : [];
  return duties.some((d) => Boolean(d.dueAt) && !d.doneAt);
}

export interface DutyRow {
  duty: string;
  label: string;
  dueAt: string | null;
  doneAt: string | null;
  remainingMs: number;
  tone: Tone;
  /** 남은 시간·완료처럼 줄 오른쪽에 보일 글 */
  text: string;
}

export function incidentDutyView(incident: Record<string, unknown>, nowMs: number): DutyRow[] {
  const duties = Array.isArray(incident.duties) ? (incident.duties as { duty?: unknown; dueAt?: unknown; doneAt?: unknown }[]) : [];
  return duties.map((d) => {
    const duty = typeof d.duty === 'string' ? d.duty : '';
    const dueAt = typeof d.dueAt === 'string' ? d.dueAt : null;
    const doneAt = typeof d.doneAt === 'string' ? d.doneAt : null;
    const dl = deadlineView(dueAt, nowMs);
    const row = { duty, label: dutyLabel(duty), dueAt, doneAt, remainingMs: dl.remainingMs };
    if (doneAt) return { ...row, tone: 'ok' as const, text: `${kstExact(doneAt)}에 했음` };
    if (dueAt === null) return { ...row, tone: 'none' as const, text: '해당하는 일이 생기면 기록합니다' };
    // 이용자 통지는 '지체 없이'라 숫자 기한이 없고, 서버는 인지 시각을 기한으로 준다. '기한이 지났다'고 적으면 틀린다
    if (duty === 'USER_NOTICE' && dl.tone === 'overdue') return { ...row, tone: 'danger' as const, text: '지체 없이 통지해야 합니다' };
    return { ...row, tone: dl.tone, text: `${kstDateTime(dueAt)}까지 · ${dl.text}` };
  });
}

/** 재인증 동작: 추출 요청·승인만 수사기관 자료(AUTHORITY_DATA). 나머지는 서버가 요구하지 않는다 */
export function reauthActOf(action: ComplianceAction): ReauthAct | null {
  return action === 'extract' || action === 'approve' ? 'AUTHORITY_DATA' : null;
}

/** 문제 응답 → 우리 글. 서버 title·detail은 싣지 않는다(frontend §4.1) */
export function complianceProblemMessage(e: { status?: number; type?: string; detail?: string }): string {
  const status = typeof e.status === 'number' ? e.status : 0;
  const type = (e.type ?? '').split('/').pop() ?? '';
  if (status === 403 && type === 'reauth-required') return '다시 로그인한 확인이 만료되었거나 이미 쓰였습니다. 다시 인증해 주세요';
  // 요청자 본인 승인(C-T59 ②): 상세에 본인 여부 칸이 없어 미리 막지 못하면 서버 403으로 알게 된다. 미리 막힘 까닭과 같은 글
  if (status === 403 && type === 'data-request-self-approval') return SELF_APPROVAL_WHY;
  if (status === 403) return '이 작업을 할 권한이 없습니다';
  if (status === 404) return '찾을 수 없습니다. 목록에서 다시 골라 주세요';
  if (status === 409 && type === 'already-taken-down') return '이미 차단했거나 철회한 통보입니다';
  if (status === 409) return '이미 처리되었거나 지금 상태에서는 할 수 없습니다. 목록을 다시 읽어 주세요';
  if (status === 413) return '파일이 너무 큽니다. PDF 한 파일 20MB까지 받습니다';
  if (status === 415) return 'PDF만 받습니다. 확장자와 첫 바이트가 PDF인지 확인해 주세요';
  if (status === 422 && (type === 'hash-mismatch' || (e.detail ?? '').includes('해시'))) return '내려받은 제출 파일과 해시가 다릅니다. 승인된 파일을 다시 내려받아 주세요';
  if (status === 422 && type === 'data-request-submission-mismatch') return '내려받은 제출 파일과 해시가 다릅니다. 승인된 파일을 다시 내려받아 주세요';
  if (status === 422 && type === 'data-request-scope-invalid') return '요청서에 없는 항목이나 기간이 들어 있습니다. 범위를 다시 골라 주세요';
  if (status === 422 && type === 'data-request-checklist-failed') return '법적 요건 점검표를 통과하지 못해 접수하지 않았습니다. 긴급 요청은 전기통신사업자 지위를 확인하기 전에는 받지 않습니다';
  if (status === 422 && type === 'incident-duty-invalid') return '이 사고에 없는 의무입니다. 상세를 다시 읽고 골라 주세요';
  if (status === 422) return '입력한 값을 다시 확인해 주세요';
  if (status === 503) return '지금은 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  if (status >= 500) return '일시적인 오류입니다. 잠시 후 다시 시도해 주세요';
  return '요청을 마치지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}
