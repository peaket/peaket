// F-04-15 SCR-046 부정 예매 조치의 사건 요약 모델(동결 로컬, LCH-310).
// 정본: docs/features/forensic-replay.md §6.7.5 '승인자가 보는 것', docs/api/openapi.yaml FraudCaseSummary.
import { consoleRoleLabel } from '@peaket/ds/console-roles';

export interface FraudSummaryTarget {
  accountId: string;
  ticketIds: readonly string[];
  holderTicketIds: readonly string[];
  appealOutcome: string;
}

export interface FraudSummary {
  caseId: string;
  eventId: string;
  /** 아직 채택하지 않은 규칙으로 찾은 묶음에서 만든 사건인가(ADR-0668 결정 3) */
  isFromRuleTrial: boolean;
  reasonCategory: string;
  accountCount: number;
  ticketCount: number;
  purchaseCount: number;
  limitPerPerson: number;
  scoreBand: 'HIGH' | 'MEDIUM' | 'LOW';
  sharedAttributes: readonly string[];
  signals: readonly string[];
  appealOutcome: string;
  appealCounts: { accepted: number; rejected: number; expired: number; submitted: number; pending: number };
  investigatorOpinion: string | null;
  cancelDeadlineAt: string;
  snapshotHash: string;
  /** 대상 가운데 소명 요청이 전달됐다는 기록이 없는 사람 수(ADR-0558) */
  appealNoticeMissingCount: number;
  targets: readonly FraudSummaryTarget[];
}

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const obj = (v: unknown): Record<string, any> | null => (typeof v === 'object' && v !== null ? (v as Record<string, any>) : null);
const len = (s: string) => Array.from(s).length;

export function mapFraudSummary(raw: Record<string, unknown>): FraudSummary | null {
  if (typeof raw.caseId !== 'string' || raw.caseId === '') return null;
  const counts = obj(raw.appealCounts) ?? {};
  return {
    caseId: raw.caseId,
    eventId: str(raw.eventId),
    isFromRuleTrial: typeof raw.ruleTrialId === 'string',
    reasonCategory: str(raw.reasonCategory),
    accountCount: num(raw.accountCount),
    ticketCount: num(raw.ticketCount),
    purchaseCount: num(raw.purchaseCount),
    limitPerPerson: num(raw.limitPerPerson, 1),
    scoreBand: raw.scoreBand === 'MEDIUM' || raw.scoreBand === 'LOW' ? raw.scoreBand : 'HIGH',
    sharedAttributes: arr(raw.sharedAttributes),
    signals: arr(raw.signals),
    appealOutcome: str(raw.appealOutcome, 'NOT_REQUESTED'),
    appealCounts: { accepted: num(counts.accepted), rejected: num(counts.rejected), expired: num(counts.expired), submitted: num(counts.submitted), pending: num(counts.pending) },
    investigatorOpinion: typeof raw.investigatorOpinion === 'string' ? raw.investigatorOpinion : null,
    cancelDeadlineAt: str(raw.cancelDeadlineAt),
    snapshotHash: str(raw.snapshotHash),
    appealNoticeMissingCount: num(raw.appealNoticeMissingCount),
    targets: Array.isArray(raw.targets) ? raw.targets.map((t) => {
      const o = t as Record<string, any>;
      return { accountId: str(o.accountId), ticketIds: arr(o.ticketIds), holderTicketIds: arr(o.holderTicketIds), appealOutcome: str(o.appealOutcome, 'NOT_REQUESTED') };
    }) : [],
  };
}

export function summaryTargets(s: FraudSummary): { label: string; accountId: string; ticketIds: readonly string[]; holderTicketIds: readonly string[]; appealOutcome: string }[] {
  return s.targets.map((t, i) => ({ label: `계정 ${i + 1}`, accountId: t.accountId, ticketIds: t.ticketIds, holderTicketIds: t.holderTicketIds, appealOutcome: t.appealOutcome }));
}

export function approveBlockReason(i: { summary: FraudSummary | null; status: string; canApprove: boolean; requesterId: string; meId: string; role: string; designations: readonly string[]; summaryViewedAt: string | null }): string | undefined {
  // 요청자 본인은 서버가 canApprove=false를 준 이유보다 먼저 '요청한 분은 승인할 수 없습니다'를 본다(d5 §7.7).
  // 두 값이 모두 비어 있는 첫 렌더에서 요청자로 오인하지 않도록 둘 다 있을 때만 견준다.
  if (i.requesterId !== '' && i.meId !== '' && i.meId === i.requesterId) return '요청한 분은 승인할 수 없습니다';
  if (!i.summary) return '사건 요약을 연 뒤에 승인할 수 있습니다';
  if (!i.canApprove) return '서버가 이 요청을 승인할 수 없다고 판정했습니다';
  if (i.role !== 'commander') return '승인 권한이 없습니다';
  if (i.designations.includes('PSEUDONYM_HANDLER')) return '가명정보 취급자는 승인할 수 없습니다';
  if (i.summaryViewedAt === null) return '사건 요약을 먼저 여세요';
  // FAILED는 원인을 고친 뒤 같은 승인 ID로 다시 실행할 수 있다(S-3, openapi ApprovalRequest·승인 경로 6584)
  if (i.status !== 'PENDING_APPROVAL' && i.status !== 'FAILED') return '지금 승인할 수 있는 요청이 아닙니다';
  return undefined;
}

export function approvalReasonError(reason: string): string | undefined {
  const n = len(reason.trim());
  if (n === 0) return '판단 이유를 적어 주세요';
  if (n > 1_000) return '판단 이유는 1,000자까지 쓸 수 있습니다';
  return undefined;
}

/** 범위를 모두 뺄 때의 안내(d5 §7.7 '모두 빼려면 반려해 주세요'). 화면은 이 글일 때 대상 칸을 잠그지 않는다 */
export const EXCLUDED_ALL_REASON = '모두 빼려면 반려해 주세요';

export function exclusionIssues(s: FraudSummary, excluded: readonly string[]): string | undefined {
  const labels = summaryTargets(s).map((t) => t.label);
  if (excluded.some((x) => !labels.includes(x))) return '요청 대상에 없는 계정입니다';
  if (excluded.length === labels.length && labels.length > 0) return EXCLUDED_ALL_REASON;
  return undefined;
}

/**
 * 승인 결과 안내 글(계획 S-5 [가정], d5 §7.7). 표 취소 글은 CANCEL_TICKETS에만 쓰고,
 * 이용 제한 걸기·풀기는 두 곳(대기열·구매)과 탈퇴 대조값을 말한다.
 */
const RESULT_GUIDANCE: Readonly<Record<string, string>> = {
  CANCEL_TICKETS: '승인하면 운영자 취소로 환급하고(공제 없음) 좌석은 정가 재판매로 돌립니다. 실행된 취소는 되돌릴 수 없습니다',
  RESTRICT: '승인하면 탈퇴 대조값을 남기고 대기열·구매 두 곳에 예매 제한을 겁니다. 세 곳 반영이 끝나야 완료입니다',
  LIFT_RESTRICTION: '승인하면 대기열·구매 두 곳의 예매 제한을 풀고 탈퇴 대조값을 지웁니다. 세 곳 반영이 끝나야 완료입니다',
};

export function fraudResultGuidance(action: string): string {
  return RESULT_GUIDANCE[action] ?? '승인하면 요청한 조치를 실행합니다. 실행 결과는 사건 기록에 남습니다';
}

/** 승인을 시작하기 전에 막을 이유(비활성 이유 → 판단 이유 → 범위). 없으면 undefined */
export function approvalStartIssue(i: { block: string | undefined; reason: string; summary: FraudSummary | null; excludedLabels: readonly string[] }): string | undefined {
  if (i.block) return i.block;
  const reasonIssue = approvalReasonError(i.reason);
  if (reasonIssue) return reasonIssue;
  if (!i.summary) return '사건 요약을 연 뒤에 승인할 수 있습니다';
  return exclusionIssues(i.summary, i.excludedLabels);
}

export function fraudApprovalBody(s: FraudSummary, i: { reason: string; excludedLabels: readonly string[] }): { reason: string; excludeAccountIds: string[]; excludeTicketIds: string[] } {
  const rows = summaryTargets(s);
  const picked = rows.filter((r) => i.excludedLabels.includes(r.label));
  return { reason: i.reason.trim(), excludeAccountIds: picked.map((r) => r.accountId), excludeTicketIds: [...new Set(picked.flatMap((r) => [...r.ticketIds, ...r.holderTicketIds]))] };
}

/** 승인 상태나 사건이 먼저 바뀌어 난 거절. 화면이 지금 상태를 다시 읽는다 */
const MOVED_PROBLEMS: Readonly<Record<string, string>> = {
  'approval-not-pending': '이미 처리됐거나 지금 판단할 수 있는 상태가 아닙니다. 지금 상태를 다시 불러왔습니다',
  'cancel-deadline-passed': '취소 마감이 지나 승인할 수 없습니다. 지금 상태를 다시 불러왔습니다',
  'fraud-case-state': '사건의 상태가 바뀌어 처리하지 못했습니다. 지금 상태를 다시 불러왔습니다',
  'precondition-failed': '다른 분이 먼저 사건을 바꿨습니다. 지금 상태를 다시 불러왔습니다',
};

export function fraudApprovalProblem(e: unknown): { message: string; reload: boolean; code?: string; isMoved?: true } {
  const o = obj(e) ?? {};
  const status = typeof o.status === 'number' ? o.status : 0;
  const code = typeof o.code === 'string' ? o.code : typeof o.type === 'string' ? o.type : undefined;
  const slug = (code ?? '').split('/').pop() ?? '';
  if (Object.hasOwn(MOVED_PROBLEMS, slug)) return { message: MOVED_PROBLEMS[slug]!, reload: true, code: slug, isMoved: true };
  if (status === 403 && slug === 'reauth-required') return { message: '다시 인증한 것이 만료되었거나 이미 썼습니다. 한 번 더 인증해 주세요', reload: false, code: slug };
  if (status >= 500) return { message: '처리하는 중에 오류가 났습니다. 지금 상태를 확인한 뒤 다시 시도해 주세요', reload: true, isMoved: true, ...(code ? { code } : {}) };
  if (status === 403) return { message: '승인 권한이 없습니다', reload: false, ...(code ? { code } : {}) };
  if (status === 422) return { message: '승인 범위가 올바르지 않습니다', reload: false, ...(code ? { code } : {}) };
  if (status === 409 && code === 'fraud-summary-not-viewed') return { message: '사건 요약을 연 기록이 없어 승인하지 못했습니다. 요약을 다시 불러온 뒤 승인해 주세요', reload: true, code };
  if (status === 409 && (code ?? '').split('/').pop() === 'appeal-notice-not-delivered') return { message: '소명 요청이 고객에게 전달됐다는 기록이 없어 승인하지 못했습니다. 전달을 기다리거나 그 계정을 빼고 승인해 주세요', reload: true, code: 'appeal-notice-not-delivered' };
  if (status === 409 && code === 'approval-already-open') return { message: '이미 진행 중인 승인 업무가 있습니다', reload: true, code };
  if (status === 404) return { message: '승인 업무를 찾을 수 없습니다', reload: false, ...(code ? { code } : {}) };
  return { message: '승인하지 못했습니다', reload: true, ...(code ? { code } : {}) };
}

// ── 화면 글(열거값 → 한국어) ──
// 모르는 값은 지어내지 않고 '확인 필요'로 적는다.

const REASON_LABELS: Readonly<Record<string, string>> = {
  MACRO_BOT: '자동화 프로그램(매크로·봇)',
  QUEUE_BYPASS: '대기열 우회 링크',
  CAPTCHA_BYPASS: '보안문자 우회',
  ACCOUNT_LENDING: '명의 대여·사들인 계정',
  LIMIT_EVASION: '1인 매수 제한 회피',
};

const LINK_LABELS: Readonly<Record<string, string>> = {
  DEVICE: '기기',
  PAYMENT_METHOD: '결제 수단',
  CONTACT: '연락처',
  IP: 'IP',
  ASN: 'ASN',
  IDENTITY_CONFLICT: '본인확인 충돌',
};

const SIGNAL_LABELS: Readonly<Record<string, string>> = {
  LINK_GRAPH: '연결 그래프',
  SYNC_STEPS: '동시 행동 군집',
  VELOCITY: '속도 규칙',
  TIMING_BASELINE: '시간 기준선',
  BYPASS_TRACE: '대기열 우회 흔적',
  POST_MATCH: '외부 게시물 대조',
};

const SCORE_BAND_LABELS: Readonly<Record<string, string>> = { HIGH: '높음', MEDIUM: '보통', LOW: '낮음' };

const APPEAL_OUTCOME_LABELS: Readonly<Record<string, string>> = {
  NOT_REQUESTED: '요청 안 함',
  PENDING: '요청함·제출 전',
  SUBMITTED: '제출함·판단 전',
  ACCEPTED: '인정',
  REJECTED: '불인정',
  EXPIRED: '기한까지 안 냄',
};

const FRAUD_ACTION_LABELS: Readonly<Record<string, string>> = {
  CANCEL_TICKETS: '표 취소와 환급',
  RESTRICT: '이용 제한',
  LIFT_RESTRICTION: '이용 제한 풀기',
};

const STATUS_LABELS: Readonly<Record<string, string>> = {
  PENDING_APPROVAL: '승인 대기',
  FAILED: '실행 실패',
  EXECUTING: '실행 중',
  DONE: '승인됨',
  REJECTED: '반려됨',
  WITHDRAWN: '철회됨',
  EXPIRED: '만료',
};

const textOf = (labels: Readonly<Record<string, string>>, value: string): string => {
  const raw = value.trim();
  return raw === '' ? '—' : (labels[raw] ?? '확인 필요');
};

export function reasonCategoryLabel(value: string): string {
  return textOf(REASON_LABELS, value);
}

export function scoreBandLabel(value: string): string {
  return textOf(SCORE_BAND_LABELS, value);
}

export function appealOutcomeLabel(value: string): string {
  return textOf(APPEAL_OUTCOME_LABELS, value);
}

export function fraudActionLabel(value: string): string {
  return textOf(FRAUD_ACTION_LABELS, value);
}

export function approvalStatusLabel(value: string): string {
  return textOf(STATUS_LABELS, value);
}

export function roleLabel(value: string): string {
  const raw = value.trim();
  return raw === '' ? '—' : (consoleRoleLabel(raw) ?? raw);
}

/** 공유 속성 목록. 빈 목록은 '없음', 모르는 값은 '확인 필요' */
export function sharedAttributeLabels(values: readonly string[]): string {
  return values.length === 0 ? '없음' : values.map((v) => textOf(LINK_LABELS, v)).join('·');
}

/** 근거 신호 목록. 빈 목록은 '없음', 모르는 값은 '확인 필요' */
export function signalLabels(values: readonly string[]): string {
  return values.length === 0 ? '없음' : values.map((v) => textOf(SIGNAL_LABELS, v)).join('·');
}

const KST = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** 서버 시각(ISO)을 '10/24(토) 16:00 KST'로 보인다. 값이 없거나 잘못되면 '—'(던지지 않는다) */
export function kstText(iso: string | null | undefined): string {
  if (typeof iso !== 'string' || iso.trim() === '') return '—';
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '—';
  const p: Record<string, string> = {};
  for (const part of KST.formatToParts(new Date(at))) p[part.type] = part.value;
  return `${p.month}/${p.day}(${p.weekday}) ${p.hour}:${p.minute} KST`;
}

/** 요청자 표시 '이름(역할)'. 이름이 없으면 역할만, 둘 다 없으면 '—'. 내부 계정 ID는 싣지 않는다 */
export function requesterText(name: string, role: string): string {
  const who = name.trim();
  const roleText = roleLabel(role);
  return who === '' ? roleText : `${who}(${roleText})`;
}

/** 승인 단추 글. 범위를 줄이면 남은 수와 뺀 수를 함께 말한다(d5 §7.7). 이용 제한은 표가 아니라 계정에 건다 */
export function fraudApproveButtonText(summary: FraudSummary, excludedLabels: readonly string[], fraudAction = 'CANCEL_TICKETS'): string {
  if (fraudAction === 'RESTRICT' || fraudAction === 'LIFT_RESTRICTION') {
    const accounts = Math.max(0, summary.accountCount - excludedLabels.length);
    const excluded = excludedLabels.length > 0 ? `(${excludedLabels.length}계정 뺌)` : '';
    return `${accounts}계정의 이용 제한${fraudAction === 'RESTRICT' ? '을' : ' 풀기를'} 승인합니다${excluded}`;
  }
  const excludedTickets = fraudApprovalBody(summary, { reason: '', excludedLabels }).excludeTicketIds.length;
  if (excludedTickets === 0) return `표 ${summary.ticketCount}장 취소와 환급을 승인합니다`;
  const left = Math.max(0, summary.ticketCount - excludedTickets);
  return `표 ${left}장 취소와 환급을 승인합니다(${excludedTickets}장 뺌)`;
}

/** 승인·반려·철회할 수 있는 상태. 실행 실패는 원인을 고친 뒤 같은 승인으로 다시 실행한다 */
export const isFraudOpen = (status: string): boolean => status === 'PENDING_APPROVAL' || status === 'FAILED';

/** 더 판단할 것이 없는 요청의 결과 글(d5 §7.7 '취소 마감 지남') */
export function fraudClosedText({ status, fraudAction, dueAt }: Pick<FraudApprovalHeader, 'status' | 'fraudAction' | 'dueAt'>): string {
  if (status === 'EXPIRED' && fraudAction === 'CANCEL_TICKETS') return `취소 마감(${kstText(dueAt)})이 지나 이 요청은 만료됐습니다. 표 취소는 실행되지 않습니다. 조사관이 이용 제한을 따로 요청할 수 있습니다`;
  if (status === 'EXPIRED') return '승인 기한이 지나 이 요청은 만료됐습니다. 조치는 실행되지 않습니다';
  if (status === 'EXECUTING') return '승인한 조치를 실행하고 있습니다. 끝나면 상태가 바뀝니다';
  if (status === 'DONE') return '승인한 조치를 실행했습니다';
  if (status === 'REJECTED') return '반려한 요청입니다. 조치는 실행되지 않습니다';
  if (status === 'WITHDRAWN') return '요청한 분이 거둔 요청입니다. 조치는 실행되지 않습니다';
  return '지금 상태를 읽지 못했습니다. 새로 고쳐 확인해 주세요';
}

/** 승인 상세(ApprovalRequest)의 머리 칸만 화면 모델로 옮긴다. 없는 칸은 빈 값으로 둔다 */
export interface FraudApprovalHeader {
  approvalId: string;
  caseId: string;
  eventId: string;
  requesterId: string;
  requesterName: string;
  requesterRole: string;
  requestedAt: string;
  reasonText: string;
  fraudAction: string;
  dueAt: string;
  status: string;
  canApprove: boolean;
  summaryViewedAt: string | null;
}

export function mapFraudApprovalHeader(raw: Record<string, unknown>, summary: FraudSummary | null): FraudApprovalHeader {
  const by = obj(raw.requestedBy) ?? {};
  return {
    approvalId: str(raw.approvalId),
    caseId: str(raw.targetRef) || (summary?.caseId ?? ''),
    eventId: summary?.eventId || str(raw.eventId),
    requesterId: str(by.adminAccountId),
    requesterName: str(by.displayName),
    requesterRole: str(by.role),
    requestedAt: str(raw.requestedAt),
    reasonText: str(raw.reasonText),
    fraudAction: str(raw.fraudAction),
    dueAt: str(raw.dueAt),
    status: str(raw.status),
    canApprove: raw.canApprove === true,
    summaryViewedAt: typeof raw.summaryViewedAt === 'string' && raw.summaryViewedAt !== '' ? raw.summaryViewedAt : null,
  };
}
