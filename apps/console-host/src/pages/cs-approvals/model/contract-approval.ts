// SCR-046 계약 조건 변경 승인 카드의 표시·판정 규칙(F-07-2, d5 §7.7·§7.13, settlement §9·§10, ADR-0060).
// 서버의 2인 승인 길(요청자가 아닌 commander가 재인증 뒤 승인, 반려는 사유 필수)을 화면이 그대로 따르게 하는 순수 함수만 둔다.
import type { ApprovalRequest } from '@peaket/api-client/model';

// 파트너 화면(SCR-065)과 같은 표기 규칙이다. 시험이 `node --test`로 이 파일만 읽으므로 런타임 의존을 두지 않는다
// (계약 화면의 정본 표기는 docs/design/d5 §7.13, 10,000bp=100%).
const guaranteeLabel = (kind: string | null | undefined): string => (kind === 'PERFORMANCE_BOND' ? '이행보증보험' : '보증금');
const formatBp = (bp: number | null | undefined): string => {
  if (bp === null || bp === undefined || !Number.isFinite(bp)) return '-';
  const value = bp / 100;
  return Number.isInteger(value) ? `${value}%` : `${value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}%`;
};
const kst = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
const kstTime = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });
const formatKst = (iso: string | null | undefined): string => {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return `${kst.format(d).replace(/\s/g, '')} ${kstTime.format(d)} KST`;
};

export type ConsoleRole = 'viewer' | 'operator' | 'commander' | 'cs_agent' | 'cs_lead';

/** 서버가 주는 계약 조건(`ApprovalRequest.contractTerms`) 가운데 화면이 쓰는 칸만 남긴 모양 */
export interface ContractTermsView {
  current: {
    commissionRateBp: number | null;
    guaranteeRateBp: number | null;
    guaranteeKind: string | null;
    validFrom: string | null;
    validUntil: string | null;
    approvalId: string | null;
  };
  requestedCommissionRateBp: number | null;
  requestedGuaranteeRateBp: number | null;
  requestedGuaranteeKind: string | null;
}

/** 계약 조건 응답을 화면 모양으로 읽는다. 지금 값이 없으면 카드가 값을 보일 수 없으므로 null */
export function contractTermsOf(raw: unknown): ContractTermsView | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.current !== 'object' || v.current === null) return null;
  const c = v.current as Record<string, unknown>;
  const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const text = (x: unknown): string | null => (typeof x === 'string' ? x : null);
  return {
    current: {
      commissionRateBp: num(c.commissionRateBp),
      guaranteeRateBp: num(c.guaranteeRateBp),
      guaranteeKind: text(c.guaranteeKind),
      validFrom: text(c.validFrom),
      validUntil: text(c.validUntil),
      approvalId: text(c.approvalId),
    },
    requestedCommissionRateBp: num(v.requestedCommissionRateBp),
    requestedGuaranteeRateBp: num(v.requestedGuaranteeRateBp),
    requestedGuaranteeKind: text(v.requestedGuaranteeKind),
  };
}

/** 이 카드가 다루는 승인 업무인가. 다른 종류(수기 조정·부정 예매 등)는 각자의 화면이 맡는다 */
export function isContractApproval(a: Pick<ApprovalRequest, 'kind' | 'status'>): boolean {
  return a.kind === 'CONTRACT_TERMS_CHANGE' && a.status === 'PENDING_APPROVAL';
}

export interface ApprovalEligibility {
  canApprove: boolean;
  /** 승인할 수 없을 때 화면에 보일 한 줄(정본 문구) */
  reason?: string;
}

/**
 * 승인 자격(settlement §9, d5 §7.7): 요청자가 아닌 commander만 승인한다.
 * 요청자 본인은 [승인]이 비활성이고 이유가 보인다. operator·CS·viewer는 요청·조회만 한다.
 */
export function approvalEligibility(a: Pick<ApprovalRequest, 'requestedBy' | 'status'>, me: { accountId: string; role: ConsoleRole }): ApprovalEligibility {
  if (me.role !== 'commander') return { canApprove: false, reason: '이 역할은 승인할 수 없습니다. 요청자와 다른 commander가 승인합니다.' };
  if (a.status !== 'PENDING_APPROVAL') return { canApprove: false, reason: '이미 처리된 승인 요청입니다.' };
  if (a.requestedBy?.adminAccountId === me.accountId) return { canApprove: false, reason: '요청한 분은 승인할 수 없습니다.' };
  return { canApprove: true };
}

export interface AdminSessionLike {
  adminAccountId?: string;
  /** 서버 값 그대로. 계약 승인은 commander만 된다(authz-matrix §6) */
  role?: string;
}

/** GET /v1/ops/auth/sessions/me 응답에서 카드가 쓰는 두 칸만 꺼낸다. 모양이 아니면 null */
export function sessionOf(raw: unknown): AdminSessionLike | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.adminAccountId !== 'string' || typeof v.role !== 'string') return null;
  return { adminAccountId: v.adminAccountId, role: v.role };
}

/** 카드가 승인 자격을 볼 때 필요한 승인 요청의 칸(계약 승인·다른 종류 모두 받는다) */
export interface CardApprovalLike {
  kind?: string;
  status?: string;
  requestedBy?: { adminAccountId?: string } | null;
  canApprove?: boolean;
}

export interface CardActions {
  canApprove: boolean;
  canReject: boolean;
  reason?: string;
}

/**
 * 카드가 지금 세션으로 승인·반려할 수 있는가(IR-01, AC-07).
 * 계약 조건 변경이 아닌 종류, 요청자 본인, commander가 아닌 역할(CS·viewer·operator)은 서버가 실수로 `canApprove`를
 * true로 줘도 막고 이유를 남긴다. 세션을 아직 못 읽었으면 서버 판정만 본다(서버도 commander·비요청자만 true다).
 */
export function cardActionsOf(a: CardApprovalLike, session: AdminSessionLike | null): CardActions {
  if (a.kind !== undefined && a.kind !== 'CONTRACT_TERMS_CHANGE') {
    return { canApprove: false, canReject: false, reason: '계약 조건 변경 요청이 아닙니다. 각 요청 종류의 화면에서 처리합니다.' };
  }
  if (a.status !== 'PENDING_APPROVAL') return { canApprove: false, canReject: false, reason: '이미 처리된 승인 요청입니다.' };
  const me = session?.adminAccountId;
  if (me !== undefined && a.requestedBy?.adminAccountId === me) return { canApprove: false, canReject: false, reason: '요청한 분은 승인할 수 없습니다.' };
  const role = session?.role;
  if (role !== undefined && role !== 'commander') return { canApprove: false, canReject: false, reason: '이 역할은 계약 조건 변경을 승인할 수 없습니다. 요청자와 다른 commander가 재인증 뒤 승인합니다.' };
  if (a.canApprove === false) return { canApprove: false, canReject: false, reason: '이 요청은 지금 계정으로 승인할 수 없습니다. 요청자와 다른 commander가 승인합니다.' };
  if (a.canApprove === true) return { canApprove: true, canReject: true };
  // 서버가 판정을 싣지 않은 응답(구판): 세션 역할로 한 번 더 본다
  if (!me || !role) return { canApprove: false, canReject: false, reason: '세션을 확인하지 못해 승인할 수 없습니다. 새로 고친 뒤 다시 시도해 주세요.' };
  const e = approvalEligibility(a as Pick<ApprovalRequest, 'requestedBy' | 'status'>, { accountId: me, role: role as ConsoleRole });
  return e.canApprove ? { canApprove: true, canReject: true } : { canApprove: false, canReject: false, ...(e.reason ? { reason: e.reason } : {}) };
}

/** 승인 카드의 현재 값↔바꿀 값 줄. 서버가 준 바꿀 값이 비어 있으면(칸을 보내지 않음) 지금 값 그대로다 */
export function contractRowsOf(terms: ContractTermsView): readonly { label: string; current: string; requested: string; changed: boolean }[] {
  const current = terms.current;
  const rows = [
    { label: '중개수수료율', current: formatBp(current.commissionRateBp), requested: formatBp(terms.requestedCommissionRateBp ?? current.commissionRateBp), change: terms.requestedCommissionRateBp !== null && terms.requestedCommissionRateBp !== undefined },
    { label: '계약 보증', current: formatBp(current.guaranteeRateBp), requested: formatBp(terms.requestedGuaranteeRateBp ?? current.guaranteeRateBp), change: terms.requestedGuaranteeRateBp !== null && terms.requestedGuaranteeRateBp !== undefined },
    { label: '보증 종류', current: guaranteeLabel(current.guaranteeKind), requested: guaranteeLabel(terms.requestedGuaranteeKind ?? current.guaranteeKind), change: terms.requestedGuaranteeKind !== null && terms.requestedGuaranteeKind !== undefined },
  ];
  return rows.map(({ label, current: c, requested, change }) => ({ label, current: c, requested, changed: change }));
}

/** 승인 본문: 계약 변경은 판단 이유가 필수가 아니다(서버 계약). 있으면 1~1000자만 보낸다 */
export function approvalBodyOf(reason?: string): { reason?: string } {
  const text = reason?.trim() ?? '';
  return text === '' ? {} : { reason: text };
}

/** 반려 본문: 사유가 필수다. 비었거나 1000자를 넘으면 보내지 않는다(undefined) */
export const REJECTION_REASON_MAX = 1000;
export function rejectionBodyOf(reason: string): { reason: string } | undefined {
  const text = reason.trim();
  return text === '' || text.length > REJECTION_REASON_MAX ? undefined : { reason: text };
}

/** 승인 카드의 오류 문구: 서버 title 원문 대신 정본의 상태별 문구만 보인다 */
export function contractApprovalProblemMessage(err: unknown): string {
  const status = (err as { status?: number } | undefined)?.status;
  const type = (err as { type?: string } | undefined)?.type ?? '';
  if (status === 403 && type.includes('reauth-required')) return '재인증이 만료되었거나 이미 썼습니다. 다시 본인확인한 뒤 승인해 주세요.';
  if (status === 403 && type.includes('self-not-allowed')) return '요청한 분은 승인할 수 없습니다. 다른 commander가 승인해야 합니다.';
  if (status === 403 && type.includes('role-required')) return '이 역할은 계약 조건 변경을 승인할 수 없습니다. 요청자와 다른 commander가 승인합니다.';
  if (status === 403) return '요청한 분은 승인할 수 없습니다. 다른 commander가 승인해야 합니다.';
  if (status === 409) return '다른 사람이 먼저 처리했습니다. 목록을 새로 고친 뒤 다시 확인해 주세요.';
  if (status === 400 || status === 422) return '보낼 값을 확인해 주세요. 반려는 사유가 필요하고, 승인은 재인증이 필요합니다.';
  if (status === 503) return '승인 업무 서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  if (status === 404) return '없는 승인 요청이거나 지금 역할로 열 수 없습니다.';
  return '요청을 보내지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
}

/**
 * 승인·반려가 실패했을 때 화면이 할 일. 403(권한·재인증)은 서버가 아무것도 바꾸지 않았으므로 보던 상태를 그대로 두고,
 * 404·409는 다른 사람이 먼저 끝냈거나 요청이 사라진 것이라 목록·상세를 다시 읽는다(AC-08, 상태 불변).
 */
export function decisionFailureOf(err: unknown): { text: string; reload: boolean } {
  const status = (err as { status?: number } | undefined)?.status;
  return { text: contractApprovalProblemMessage(err), reload: status === 404 || status === 409 };
}

/** 카드 머리의 요청 정보 한 줄(요청자·요청 시각·기한) */
export function approvalMetaOf(a: { requestedBy?: { displayName?: string | null; adminAccountId?: string } | null; requestedAt?: string | null; dueAt?: string | null }): string {
  const who = a.requestedBy?.displayName ?? a.requestedBy?.adminAccountId ?? '요청자';
  const at = a.requestedAt ? formatKst(a.requestedAt) : '-';
  const due = a.dueAt ? ` · 기한 ${formatKst(a.dueAt)}` : '';
  return `${who} · ${at}${due}`;
}
