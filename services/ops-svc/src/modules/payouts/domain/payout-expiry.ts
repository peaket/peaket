// 15시 미승인 만료의 판정(settlement §5.1 '만료 응답 유실', ADR-0452 '고침', F-06-3 IR-02). 입출력이 없는 순수 함수만 둔다.
import type { PayoutApprovalRecord } from './payout-approval.js';

/** 만료했는지 알 수 없게 된 까닭. 오류 원문은 DB·로그에 넣지 않고 이 이름만 남긴다(docs/data.md last_error) */
export type ExpiryUnknownReason = 'NO_RESPONSE' | 'UNAVAILABLE' | 'REJECTED' | 'BAD_REPLY';
/** 만료는 확인했지만 알림·경보를 보내지 못한 까닭 */
export type ExpiryDeliveryFailure = 'NOTIFY_FAILED' | 'ALERT_FAILED';

/** payment가 만료를 확인해 준 답. 날짜와 판매자 목록은 payment에 남은 처음 값이다 */
export interface ConfirmedExpiry {
  readonly postponedPayoutDate: string;
  /** 정렬·중복 없음. 답에 없으면 빈 목록 */
  readonly promoterIds: readonly string[];
  /** 이 호출이 만료 전이를 했는가. 칸이 없는 옛 응답은 처음으로 본다(S1c IR-01) */
  readonly firstExpiry: boolean;
}

/** 원장 한 행의 상태. REQUESTED는 답을 모름, CONFIRMED는 payment가 만료를 확인함, REFUSED는 만료하지 않았다고 확인함 */
export type ExpiryAttemptStatus = 'REQUESTED' | 'CONFIRMED' | 'REFUSED';

/** 알림 보내기를 잡은 시간 [가정](docs/data.md §5). 만료 작업 간격(5분)보다 짧아야 멈춘 파드의 몫을 다음 바퀴가 이어 보낸다 */
export const EXPIRY_DELIVERY_CLAIM_MS = 2 * 60_000;

/** 앱 시계 밀리초를 KST 날짜(YYYY-MM-DD)로 바꾼다. 미룬 지급일과 견주는 기준이다 */
export const kstDateOf = (nowMs: number): string => new Date(nowMs + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** 만료를 확인했고 이 ops가 알림을 맡았는데 아직 다 보내지 못했는가 */
export const isUndelivered = (r: { readonly status: ExpiryAttemptStatus; readonly notifyRequired: boolean; readonly notifiedAtMs: number | null }): boolean =>
  r.status === 'CONFIRMED' && r.notifyRequired && r.notifiedAtMs === null;

/** 밀린 묶음의 수와 그 가운데 가장 이른 시각(없으면 null) */
export interface ExpiryBacklogSide {
  readonly count: number;
  readonly oldestAtMs: number | null;
}

const isDate = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const at = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(v);
};

/** 200 본문의 판정. 모양이 하나라도 틀리면 undefined이고 만료로 세지 않는다(거짓 성공 금지, ASVS v5.0.0-16.5.3) */
export function expiryAnswerOf(raw: unknown): ConfirmedExpiry | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { status, postponedPayoutDate, promoterIds, firstExpiry } = raw as Record<string, unknown>;
  if (status !== 'EXPIRED' || !isDate(postponedPayoutDate)) return undefined;
  const ids: unknown = promoterIds ?? [];
  if (!Array.isArray(ids) || !ids.every((id): id is string => typeof id === 'string')) return undefined;
  return { postponedPayoutDate, promoterIds: [...new Set(ids.filter((id) => id !== ''))].sort(), firstExpiry: firstExpiry !== false };
}

/**
 * 만료 호출이 던진 것의 판정. problem은 payment가 준 오류 응답이고, 응답이 없었으면(시간 초과·연결 끊김·잘린 본문) undefined다. NOT_EXPELLABLE은 payment가 만료하지 않았다고 확인한 것이고, BATCH_GONE(404)은 반려로 사라졌는지를 부르는 쪽이 더 봐야 한다.
 * 나머지는 payment에서 만료됐을 수도 있어 모름이다.
 */
export function expiryFailureOf(problem: { readonly status: number; readonly slug: string } | undefined): 'NOT_EXPELLABLE' | 'BATCH_GONE' | Exclude<ExpiryUnknownReason, 'BAD_REPLY'> {
  if (!problem) return 'NO_RESPONSE';
  if (problem.status === 409 && problem.slug === 'payout-batch-not-expellable') return 'NOT_EXPELLABLE';
  if (problem.status === 404) return 'BATCH_GONE';
  return problem.status >= 500 ? 'UNAVAILABLE' : 'REJECTED';
}

/**
 * 이 ops가 알림·경보를 맡는가. 승인이 대기 중이던 묶음, 첫 만료라는 답, 답을 모르던 시도가 앞에 있던 묶음이면 맡는다.
 * 앞선 시도는 목록이 아니라 이번 호출 전에 적은 행이 알려 준다(attempts에는 이번 시도가 들어 있다).
 */
export const ownsNotice = (i: { approvalPending: boolean; firstExpiry: boolean; attempt: { readonly status: ExpiryAttemptStatus; readonly attempts: number } }): boolean =>
  i.approvalPending || i.firstExpiry || (i.attempt.status === 'REQUESTED' && i.attempt.attempts > 1);

/** 실행 중인 승인을 멈춘 것으로 보는 시간 [가정](settlement §5.1 '승인 행과 묶음이 어긋난 때'). 실행이 쓰는 payment 호출 둘의 한도(10초씩)보다 훨씬 길다 */
const EXECUTING_STALLED_MS = 15 * 60_000;

/** EXPIRE: 만료한다(approvalId는 요청·알림에 쓸 승인, 없으면 null). SKIP: 이 길로는 건드리지 않는다. IMPOSSIBLE: 있을 수 없는 짝이라 실패로 드러낸다 */
export type PendingBatchLane = { readonly kind: 'EXPIRE'; readonly approvalId: string | null } | { readonly kind: 'SKIP' } | { readonly kind: 'IMPOSSIBLE' };

type ApprovalFacts = Pick<PayoutApprovalRecord, 'approvalId' | 'status' | 'createdAt' | 'updatedAt'>;

const newest = (a: ApprovalFacts, b: ApprovalFacts): ApprovalFacts => {
  const diff = a.createdAt.getTime() - b.createdAt.getTime();
  return diff > 0 || (diff === 0 && a.approvalId > b.approvalId) ? a : b;
};

/**
 * payment에서 승인 대기인 묶음을 ops 승인 상태로 가른다. 승인이 여럿이면 만료하지 않는 쪽이 이기고, 모두 만료해도 되면 가장 최근에 만든 하나를 고른다
 * (저장소가 주는 차례에 기대지 않는다).
 */
export function pendingBatchLane(approvals: readonly ApprovalFacts[], nowMs: number): PendingBatchLane {
  const pending = approvals.some((a) => a.status === 'PENDING_APPROVAL');
  const running = approvals.some((a) => a.status === 'EXECUTING' && nowMs - a.updatedAt.getTime() < EXECUTING_STALLED_MS);
  if (pending || running) return { kind: 'SKIP' };
  if (approvals.some((a) => a.status !== 'FAILED' && a.status !== 'EXECUTING')) return { kind: 'IMPOSSIBLE' };
  return { kind: 'EXPIRE', approvalId: approvals.length === 0 ? null : approvals.reduce(newest).approvalId };
}
