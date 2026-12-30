// SCR-046 예매 제한(BOOKING_RESTRICTION) 승인 카드의 값 해석(F-06-4-console, R-T13 ②③④, GAT-310).
// 정본: docs/design/d5-screen-blueprint.md §7.7, docs/features/transfer-refund.md §11 R-T13,
// docs/adr/0422-restriction-execution-wait-dispatch-alert-abuse-flag.md 결정 3·4, docs/api/openapi.yaml ApprovalRequest.
// 세 갈래는 reasonCode로 가른다: ABUSE_FLAG는 남용 표시 건 확인(걸기), APPEAL은 예매 제한 소명 확인(풀기), DIRECT_LIFT는 CS 책임자가 스스로 풂(ADR-0679).
// 승인 화면에는 팬 계정 ID·이름·전화·계좌·CI/DI·결제수단·증빙 파일을 싣지 않는다(서버 ApprovalRequest에 targetRef만 온다).
// 승인·반려 판정은 cs_lead이면서 서버 canApprove가 참일 때만 열고, 철회는 두지 않는다(요청자가 시스템이라 철회할 사람이 없다).
// node --test가 이 파일만 읽으므로 런타임 의존을 두지 않는다(ApprovalView·Actor는 타입만 가져온다).
import type { Actor, ApprovalView } from './live';

export type RestrictionBranch = 'ABUSE_FLAG' | 'APPEAL' | 'DIRECT_LIFT';

export interface RestrictionSummary {
  branch: RestrictionBranch;
  heading: string;
  targetRef: string;
  targetHref: string;
  targetLinkLabel: string;
  /** '고객 취소 수' / '소명 인정' */
  reasonCategory: string;
  reasonText: string;
  /** 요청자. 시스템이면 계정 ID를 그리지 않고 '시스템'만 둔다 */
  requesterText: string;
  requestedAtText: string;
  /** 'CS 책임자 1명' 또는 확인 뒤 '확인자 {adminAccountId}' */
  confirmation: string;
  dueText: string;
  /** 제한 기간·소명 기한은 승인 전에 지어내지 않고 정책 문구로만 둔다(ADR-0422 결정 4) */
  policyNote: string;
  resultText: string;
}

const KST = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

/** KST 'M. D. HH:mm'. 값이 없거나 틀리면 '—' */
function kstText(iso: string | null | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  return Number.isFinite(t) ? KST.format(new Date(t)).replace(/\s+/g, ' ') : '—';
}

const HEADINGS: Readonly<Record<RestrictionBranch, string>> = {
  ABUSE_FLAG: '남용 표시 확인',
  APPEAL: '예매 제한 소명 확인',
  DIRECT_LIFT: '예매 제한 풀기',
};

const REASON_CATEGORIES: Readonly<Record<RestrictionBranch, string>> = {
  ABUSE_FLAG: '고객 취소 수',
  APPEAL: '소명 인정',
  DIRECT_LIFT: 'CS 책임자 판단',
};

const POLICY_NOTES: Readonly<Record<RestrictionBranch, string>> = {
  ABUSE_FLAG: '승인하면 30일 제한과 소명 기한 3일이 적용됩니다. 실제 값은 승인 뒤 팬 화면의 제한 상태에서 확인합니다.',
  APPEAL: '소명을 받아들이면 30일 제한이 풀립니다. 소명 기한 3일은 제한을 걸 때 정해지고, 실제 값은 승인 뒤 팬 화면의 제한 상태에서 확인합니다.',
  DIRECT_LIFT: 'CS 책임자가 소명을 기다리지 않고 풀었습니다. 실제 상태는 팬 화면의 제한 상태에서 확인합니다.',
};

const EXECUTING_TEXT = '대기열과 예매 두 곳에 반영을 기다리는 중입니다. 반영되면 저절로 완료로 바뀝니다.';
const DEADLINE_TEXT = '처리 기한이 지나 실행하지 못했습니다. 원인을 고친 뒤 승인 기한 안에 다시 확인할 수 있습니다.';
const FAILED_TEXT = '실행하지 못했습니다. 원인을 고친 뒤 승인 기한 안에 다시 확인할 수 있습니다.';

/** 상태별 결과 문장(화면이 정하는 글). 두 갈래의 같은 상태가 섞이지 않게 표로 가른다 */
const RESULT_TEXTS: Readonly<Record<RestrictionBranch, Readonly<Record<string, string>>>> = {
  ABUSE_FLAG: {
    PENDING_APPROVAL: '확인을 기다립니다. 확인 전에는 예매할 수 있습니다.',
    EXECUTING: EXECUTING_TEXT,
    DONE: '예매 제한을 걸었습니다. 기간·소명 기한은 팬 화면의 제한 상태에 보입니다.',
    FAILED: FAILED_TEXT,
    REJECTED: '확인을 반려했습니다. 예매 제한은 바뀌지 않았습니다.',
    EXPIRED: '승인 기한이 지나 만료되었습니다. 남용 표시 건은 열린 채 남습니다.',
  },
  APPEAL: {
    PENDING_APPROVAL: '소명을 기다립니다. 받아들이면 제한이 풀리고, 반려하면 유지됩니다.',
    EXECUTING: EXECUTING_TEXT,
    DONE: '예매 제한을 풀었습니다.',
    FAILED: FAILED_TEXT,
    REJECTED: '소명을 반려했습니다. 예매 제한은 유지됩니다.',
    EXPIRED: '승인 기한이 지나 만료되었습니다. 소명 건은 열린 채 남습니다.',
  },
  DIRECT_LIFT: {
    EXECUTING: EXECUTING_TEXT,
    DONE: '예매 제한을 풀었습니다.',
    FAILED: FAILED_TEXT,
  },
};

const isBranch = (v: unknown): v is RestrictionBranch => typeof v === 'string' && Object.hasOwn(HEADINGS, v);

const TARGET_LINKS: Readonly<Record<RestrictionBranch, (ref: string) => Pick<RestrictionSummary, 'targetHref' | 'targetLinkLabel'>>> = {
  ABUSE_FLAG: (ref) => ({ targetHref: `/cs/inbox/${ref}`, targetLinkLabel: '남용 표시 건 열기' }),
  APPEAL: () => ({ targetHref: '/cs/inbox?kind=APPEAL', targetLinkLabel: '소명 건 목록 열기' }),
  DIRECT_LIFT: () => ({ targetHref: '/cs/inbox', targetLinkLabel: '예매 제한 목록 열기' }),
};

function resultTextOf(branch: RestrictionBranch, status: string, closeReason: string | null): string {
  if (status === 'FAILED') return closeReason === 'EXECUTION_DEADLINE' ? DEADLINE_TEXT : FAILED_TEXT;
  return RESULT_TEXTS[branch][status] ?? '처리 상태를 확인해 주세요.';
}

/**
 * 예매 제한 승인 카드의 값. 이 종류·세 갈래(reasonCode)가 아니면 null(카드를 그리지 않는다).
 * 금액(amount)은 이 종류에서 뜻이 없어 옮기지 않는다.
 */
export function restrictionSummaryOf(view: ApprovalView | null | undefined): RestrictionSummary | null {
  if (!view || view.kind !== 'BOOKING_RESTRICTION') return null;
  if (!isBranch(view.reasonCode)) return null;
  const branch = view.reasonCode;
  const requester = view.requestedBy?.role === 'system' ? '시스템' : (view.requestedBy?.displayName ?? view.requestedBy?.adminAccountId ?? '—');
  const approvals = Array.isArray(view.approvals) ? view.approvals.filter((v): v is string => typeof v === 'string' && v !== '') : [];
  return {
    branch,
    heading: HEADINGS[branch],
    targetRef: view.targetRef,
    ...TARGET_LINKS[branch](view.targetRef),
    // 사람이 넘긴 남용 표시는 현장 확인 건에서 왔다(ADR-0532). 시스템 표시는 고객 취소 수다
    reasonCategory: branch === 'ABUSE_FLAG' && requester !== '시스템' ? '현장 확인 부정 의심' : REASON_CATEGORIES[branch],
    reasonText: view.reasonText,
    requesterText: requester,
    requestedAtText: kstText(view.requestedAt),
    confirmation: approvals.length > 0 ? `확인자 ${approvals[0]}` : 'CS 책임자 1명',
    dueText: kstText(view.dueAt),
    policyNote: POLICY_NOTES[branch],
    resultText: resultTextOf(branch, view.status, view.closeReason),
  };
}

/** 확인·반려를 그릴 수 있는가: cs_lead이면서 서버 canApprove가 참이고 열린(PENDING_APPROVAL·FAILED) 상태일 때만 */
export function restrictionDecisionOf(view: ApprovalView, actor: Actor): { approve: boolean; reject: boolean; withdraw: boolean } {
  const open = view.status === 'PENDING_APPROVAL' || view.status === 'FAILED';
  // 소명 글을 읽지 못했으면 받아들일지 판단할 수 없다(ADR-0625)
  const allow = actor.role === 'cs_lead' && view.canApprove === true && open && view.restrictionAppeal?.bodyUnavailable !== true;
  return { approve: allow, reject: allow, withdraw: false };
}

export const RESTRICTION_REASON_MAX = 1000;

/** 반려 사유는 필수다(1~1,000자). 보낼 수 있으면 null, 아니면 화면에 보일 한 줄 */
export function restrictionRejectIssue(reason: string): string | null {
  const text = reason.trim();
  if (text === '') return '반려 사유를 적어 주세요';
  if (text.length > RESTRICTION_REASON_MAX) return '반려 사유는 1,000자까지입니다';
  return null;
}

/** 승인 본문: 판단 이유는 선택이다(1~1,000자). 비었거나 너무 길면 보내지 않는다 */
export function restrictionApproveBody(reason?: string): { reason?: string } {
  const text = reason?.trim() ?? '';
  return text === '' || text.length > RESTRICTION_REASON_MAX ? {} : { reason: text };
}

const OPEN_APPROVAL_STATUSES: ReadonlySet<string> = new Set(['PENDING_APPROVAL', 'EXECUTING', 'FAILED']);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * 승인 목록에서 targetRef가 같은 열린 BOOKING_RESTRICTION 하나를 찾는다.
 * 목록 API는 kind 질의를 서버가 무시하므로 화면이 직접 거른다(계획 §3.2). 없으면 null.
 */
export function restrictionApprovalOf(page: unknown, targetRef: string): { approvalId: string; status: string } | null {
  const items = isRecord(page) && Array.isArray(page.items) ? page.items : [];
  for (const row of items) {
    if (!isRecord(row)) continue;
    if (row.kind !== 'BOOKING_RESTRICTION' || row.targetRef !== targetRef) continue;
    if (typeof row.approvalId !== 'string' || row.approvalId === '') continue;
    if (typeof row.status !== 'string' || !OPEN_APPROVAL_STATUSES.has(row.status)) continue;
    return { approvalId: row.approvalId, status: row.status };
  }
  return null;
}

const typeOf = (v: unknown): string => (typeof v === 'string' ? (v.split('/').pop() ?? '') : '');

export interface RestrictionError {
  kind: 'role' | 'reauth' | 'not-pending' | 'expired' | 'stale' | 'other';
  text: string;
}

/** 승인·반려 오류를 화면 문구로 옮긴다(403 역할·재인증, 409 이미 처리·만료, 412 먼저 고침) */
export function restrictionErrorOf(problem: unknown, status: number): RestrictionError {
  const type = typeOf(isRecord(problem) ? problem.type : undefined);
  if (status === 403 && type === 'reauth-required') return { kind: 'reauth', text: '재인증이 만료되었거나 이미 썼습니다. 다시 본인확인한 뒤 확인해 주세요.' };
  if (status === 403 && type === 'approval-self-not-allowed') return { kind: 'role', text: '이 표시를 넘긴 분은 확인할 수 없습니다. 다른 CS 책임자가 확인합니다.' };
  if (status === 403) return { kind: 'role', text: '예매 제한 확인은 CS 책임자만 합니다.' };
  if (status === 409 && type === 'approval-expired') return { kind: 'expired', text: '승인 기한이 지나 만료되었습니다. 건은 열린 채 남습니다.' };
  if (status === 409) return { kind: 'not-pending', text: '이미 처리했거나 승인 대기 상태가 아닙니다. 다시 불러와 확인해 주세요.' };
  if (status === 412) return { kind: 'stale', text: '다른 곳에서 먼저 처리했습니다. 다시 불러온 뒤 확인해 주세요.' };
  return { kind: 'other', text: '처리하지 못했습니다. 다시 불러와 확인해 주세요.' };
}
