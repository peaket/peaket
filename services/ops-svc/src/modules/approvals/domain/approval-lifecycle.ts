// 승인 업무 수명주기 도메인(F-06-3, transfer-refund §3.2·§7.2, POL-038).
// 요청자 역할·승인 역할·기한·1영업일 상위 알림·만료·대상 변경 판정을 종류별로 정한다.
// 값은 정본에서 가져오고, 시험은 이 파일을 직접 import하지 않고 HTTP 바깥 경계만 본다.
import type { OpsActor } from '../../payouts/index.js';

export class ApprovalLifecycleProblem extends Error {
  constructor(
    readonly type: string,
    readonly status: number,
    readonly title: string,
  ) {
    super(title);
    this.name = 'ApprovalLifecycleProblem';
  }
}

export const LIFECYCLE_KINDS = ['SYSTEM_FAULT_REFUND', 'DISCRETIONARY_WAIVER', 'TRANSFER_RECLAIM', 'MINOR_CONTRACT_CANCEL'] as const;
export type LifecycleKind = (typeof LIFECYCLE_KINDS)[number];

/** 일반 요청 경로가 받지 않는 종류(계약·역할·지급·조정·판매 중지·부정 예매·예매 제한) */
export const NOT_ALLOWED_KINDS = [
  'PAYOUT_BATCH',
  'SETTLEMENT_ADJUSTMENT',
  'COMMANDER_ROLE_CHANGE',
  'CONTRACT_TERMS_CHANGE',
  'SALE_SUSPENSION',
  'SALE_RESUMPTION',
  'FRAUD_ACTION',
  'BOOKING_RESTRICTION',
] as const;

export type LifecycleStatus = 'PENDING_APPROVAL' | 'ESCALATED' | 'REJECTED' | 'WITHDRAWN' | 'EXPIRED' | 'EXECUTING' | 'DONE' | 'FAILED';

export interface LifecycleVote {
  approverId: string;
  role: string;
  votedAt: Date;
  reason: string | null;
}

/** 양도 회수의 예고와 소명(ADR-0623). SENDING은 보내기 시작했지만 닿았는지 모르는 상태다 */
export type ReclaimNoticeState = 'NONE' | 'SENDING' | 'OPEN' | 'CLOSED';
export interface ReclaimNotice {
  eventId: string;
  seatLabel: string | null;
  state: ReclaimNoticeState;
  appealId: string | null;
  appealSubmittedAt: Date | null;
}

/** 받은 사람에게 알릴 결과. 아직 정해지지 않았으면 null */
export type ReclaimOutcome = 'NOT_RECLAIMED' | 'RECLAIMED';

export interface ApprovalLifecycleRecord {
  approvalId: string;
  kind: LifecycleKind;
  targetRef: string;
  relatedOrderIds: string[];
  amount: number;
  reasonCode: string;
  reasonText: string;
  evidenceChecked: string | null;
  /** 결제자 계정. 응답·감사·로그에는 싣지 않는다(TR-09). */
  targetAccountId: string | null;
  /** 양도 회수 승인 시점의 보유자(기대 값, IR-08) */
  expectedHolderAccountId: string | null;
  /** 반려한 승인자(IR-14) */
  approverId: string | null;
  requesterId: string;
  requesterRole: string;
  approverRoles: string[];
  approvals: LifecycleVote[];
  requiredApprovals: number;
  status: LifecycleStatus;
  closeReason: string | null;
  dueAt: Date;
  /** 양도 회수의 소명 기한(요청 + 1일). 이 전에는 승인할 수 없다. */
  appealNotBefore: Date | null;
  entryStartsAt: Date | null;
  escalatedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  /** 양도 회수에만. 예고가 생기기 전에 만든 업무에는 없다 */
  reclaim?: ReclaimNotice;
}

/** 승인 화면의 '받은 분 소명'(openapi ReclaimAppealBrief) */
export interface ReclaimAppealBrief {
  noticeSent: boolean;
  dueAt: string | null;
  submittedAt: string | null;
  body: string | null;
  bodyUnavailable: boolean;
}

export interface ApprovalLifecycleView {
  approvalId: string;
  kind: LifecycleKind;
  targetRef: string;
  amount: number;
  reasonCode: string;
  reasonText: string;
  evidenceChecked?: string;
  requiredApprovals: number;
  approvals: string[];
  status: LifecycleStatus;
  requestedBy: { adminAccountId: string; displayName: null; role: string };
  requestedAt: string;
  canApprove: boolean;
  dueAt: string;
  closeReason: string | null;
  version: number;
  reclaimAppeal?: ReclaimAppealBrief;
}

/** 회수가 실제로 끝난 업무인가. SKIPPED_*는 ticket-svc가 영영 건너뛰기로 남긴 결과라 다시 실행해도 같다. 연결 실패의 FAILED는 아직 모른다 */
export const reclaimOutcomeOf = (r: Pick<ApprovalLifecycleRecord, 'status' | 'closeReason'>): ReclaimOutcome | null => {
  if (r.status === 'DONE') return 'RECLAIMED';
  if (r.status === 'REJECTED' || r.status === 'WITHDRAWN' || r.status === 'EXPIRED') return 'NOT_RECLAIMED';
  return r.status === 'FAILED' && (r.closeReason ?? '').startsWith('SKIPPED_') ? 'NOT_RECLAIMED' : null;
};

const ALLOWED_APPROVER_ROLES: Record<LifecycleKind, readonly string[]> = {
  SYSTEM_FAULT_REFUND: ['cs_lead'],
  DISCRETIONARY_WAIVER: ['cs_lead'],
  TRANSFER_RECLAIM: ['commander'],
  MINOR_CONTRACT_CANCEL: ['cs_lead'],
};

const REQUESTER_ROLES: Record<LifecycleKind, readonly string[]> = {
  SYSTEM_FAULT_REFUND: ['cs_agent'],
  DISCRETIONARY_WAIVER: ['cs_agent'],
  TRANSFER_RECLAIM: ['cs_lead'],
  MINOR_CONTRACT_CANCEL: ['cs_agent'],
};

/** 종류별 승인 역할. 재량 면제는 2인(3)일 때만 commander가 더해진다. */
export const approverRolesOf = (kind: LifecycleKind, requiredApprovals: number): string[] => {
  const base = [...ALLOWED_APPROVER_ROLES[kind]];
  if (kind === 'DISCRETIONARY_WAIVER' && requiredApprovals === 3 && !base.includes('commander')) base.push('commander');
  return base;
};

/** 이 역할이 승인·반려할 수 있는 종류. 재량 면제는 2인(3)일 때만 commander의 몫이라 그 조건을 함께 준다 */
export const approvableBy = (role: string): { kind: LifecycleKind; requiredApprovals?: number }[] =>
  LIFECYCLE_KINDS.flatMap((kind) => {
    if (approverRolesOf(kind, 2).includes(role)) return [{ kind }];
    return approverRolesOf(kind, 3).includes(role) ? [{ kind, requiredApprovals: 3 }] : [];
  });

/** 요청자와 그 업무를 승인·반려할 수 있는 역할만 읽는다(openapi getOpsApprovalRequest) */
export const canSeeLifecycle = (r: Pick<ApprovalLifecycleRecord, 'requesterId' | 'approverRoles'>, actor: Pick<OpsActor, 'accountId' | 'role'>): boolean =>
  r.requesterId === actor.accountId || r.approverRoles.includes(actor.role);

/**
 * 승인 업무를 만든 길. CASE_ACTION은 CS 처리함 건의 처리 행동(POST /v1/ops/cases/{caseId}/system-refund·cancellation-decision)이다.
 * 그 경로는 cs_lead만 부르므로(openapi x-peaket-roles) 시스템 잘못 환불의 요청 역할에 cs_lead를 더하고 요청 역할은 실제 역할로 남긴다(ADR-0423 결정 4)
 */
export type LifecycleRequestOrigin = 'CASE_ACTION';

/** 건 경로에서 시스템 잘못 환불을 요청할 수 있는 역할(일반 경로 §3.2 cs_agent에 더한다, ADR-0423 결정 4) */
const CASE_ACTION_REQUESTER_ROLES: Partial<Record<LifecycleKind, readonly string[]>> = {
  SYSTEM_FAULT_REFUND: ['cs_lead'],
};

export const canRequestKind = (kind: LifecycleKind, actorRole: string, origin?: LifecycleRequestOrigin): boolean =>
  REQUESTER_ROLES[kind].includes(actorRole) || (origin === 'CASE_ACTION' && (CASE_ACTION_REQUESTER_ROLES[kind] ?? []).includes(actorRole));

export const isLifecycleKind = (kind: string): kind is LifecycleKind => (LIFECYCLE_KINDS as readonly string[]).includes(kind);

/** KST 기준 영업일 더하기(주말만 뺀다). 시각은 그대로 둔다. */
export function addBusinessDaysKst(ms: number, days: number): number {
  const d = new Date(ms);
  let left = days;
  while (left > 0) {
    d.setTime(d.getTime() + 86_400_000);
    const day = new Date(d.getTime() + 9 * 3_600_000).getUTCDay();
    if (day !== 0 && day !== 6) left -= 1;
  }
  return d.getTime();
}

/** 지급일 다음 은행 영업일(토·일만 뺀다). */
export function nextBusinessDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const at = new Date(Date.UTC(y!, m! - 1, d!));
  do {
    at.setUTCDate(at.getUTCDate() + 1);
  } while (at.getUTCDay() === 0 || at.getUTCDay() === 6);
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}-${String(at.getUTCDate()).padStart(2, '0')}`;
}

/**
 * 화면이 쓰는 승인 업무 보기. canApprove는 대기·상향·실패 상태에서 요청자가 아닌 승인 역할에게 참이고,
 * 실패(FAILED)는 이미 표를 낸 사람도 다시 실행할 수 있게 한 번 더 연다.
 */
export const lifecycleView = (r: ApprovalLifecycleRecord, actor: OpsActor): ApprovalLifecycleView => {
  const voted = r.approvals.some((v) => v.approverId === actor.accountId);
  const pending = r.status === 'PENDING_APPROVAL' || r.status === 'ESCALATED' || r.status === 'FAILED';
  return {
    approvalId: r.approvalId,
    kind: r.kind,
    targetRef: r.targetRef,
    amount: r.amount,
    reasonCode: r.reasonCode,
    reasonText: r.reasonText,
    ...(r.evidenceChecked ? { evidenceChecked: r.evidenceChecked } : {}),
    requiredApprovals: r.requiredApprovals,
    approvals: r.approvals.map((v) => v.approverId),
    status: r.status,
    requestedBy: { adminAccountId: r.requesterId, displayName: null, role: r.requesterRole },
    requestedAt: r.createdAt.toISOString(),
    canApprove: pending && r.requesterId !== actor.accountId && r.approverRoles.includes(actor.role) && (!voted || r.status === 'FAILED'),
    dueAt: r.dueAt.toISOString(),
    closeReason: r.closeReason,
    version: r.version,
    ...(r.reclaim
      ? {
          reclaimAppeal: {
            noticeSent: r.reclaim.state === 'OPEN' || r.reclaim.state === 'CLOSED',
            dueAt: r.appealNotBefore?.toISOString() ?? null,
            submittedAt: r.reclaim.appealSubmittedAt?.toISOString() ?? null,
            body: null,
            bodyUnavailable: false,
          },
        }
      : {}),
  };
};
