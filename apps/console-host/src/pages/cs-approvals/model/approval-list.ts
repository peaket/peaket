// SCR-046 승인 업무 목록의 거르기. 주소의 질의가 원본이라 상세를 열었다 돌아와도, 링크를 나눠도 같은 목록이 보인다.
import type { ListOpsApprovalRequestsParams } from '@peaket/api-client/model';
import type { ApprovalKind } from './live';

export type ListScope = 'all' | 'awaiting' | 'requested';
export type ListStatus = 'open' | 'closed' | 'all';

export interface ListFilter {
  scope: ListScope;
  kind: ApprovalKind | null;
  status: ListStatus;
}

export const SCOPES: readonly { key: ListScope; label: string }[] = [
  { key: 'all', label: '전체' },
  { key: 'awaiting', label: '내 승인 대기' },
  { key: 'requested', label: '내가 요청' },
];
export const LIST_STATUSES: readonly { key: ListStatus; label: string }[] = [
  { key: 'open', label: '진행 중' },
  { key: 'closed', label: '끝남' },
  { key: 'all', label: '모두' },
];

type StatusParam = NonNullable<ListOpsApprovalRequestsParams['status']>;
/** 실행 실패는 다시 실행할 일이 남아 진행 중이다. 빼면 상세 주소를 아는 사람만 다시 실행할 수 있다(IR-05) */
const STATUS_PARAMS: Record<ListStatus, StatusParam | undefined> = {
  open: ['REQUESTED', 'PENDING_APPROVAL', 'ESCALATED', 'APPROVED', 'EXECUTING', 'FAILED'],
  closed: ['DONE', 'REJECTED', 'WITHDRAWN', 'EXPIRED'],
  all: undefined,
};

/** 그 역할이 요청하거나 승인할 수 있는 종류. 목록에 나올 수 없는 종류는 고르게 하지 않는다(판매 중지·재개는 운영 명령 화면이 맡는다) */
const KINDS_BY_ROLE: Record<string, readonly ApprovalKind[]> = {
  cs_agent: ['SYSTEM_FAULT_REFUND', 'DISCRETIONARY_WAIVER', 'MINOR_CONTRACT_CANCEL', 'BOOKING_RESTRICTION'],
  cs_lead: ['SYSTEM_FAULT_REFUND', 'DISCRETIONARY_WAIVER', 'MINOR_CONTRACT_CANCEL', 'TRANSFER_RECLAIM', 'BOOKING_RESTRICTION', 'SETTLEMENT_ADJUSTMENT', 'FRAUD_ACTION'],
  operator: ['PAYOUT_BATCH', 'CONTRACT_TERMS_CHANGE', 'PAYMENT_REFUND_RESEND', 'PAYMENT_LEDGER_CORRECTION'],
  commander: ['DISCRETIONARY_WAIVER', 'TRANSFER_RECLAIM', 'PAYOUT_BATCH', 'SETTLEMENT_ADJUSTMENT', 'CONTRACT_TERMS_CHANGE', 'COMMANDER_ROLE_CHANGE', 'FRAUD_ACTION', 'PAYMENT_REFUND_RESEND', 'PAYMENT_LEDGER_CORRECTION'],
};
export const kindsFor = (role: string): readonly ApprovalKind[] => KINDS_BY_ROLE[role] ?? [];

const ALL_KINDS: ReadonlySet<string> = new Set(Object.values(KINDS_BY_ROLE).flat());

export function listFilterOf(search: URLSearchParams): ListFilter {
  const scope = search.get('scope');
  const kind = search.get('kind') ?? '';
  const status = search.get('status');
  return {
    scope: scope === 'awaiting' || scope === 'requested' ? scope : 'all',
    kind: ALL_KINDS.has(kind) ? (kind as ApprovalKind) : null,
    status: status === 'closed' || status === 'all' ? status : 'open',
  };
}

/** 거르기를 주소의 질의로. 처음 값은 적지 않는다 */
export function listSearchOf({ scope, kind, status }: ListFilter): string {
  const search = new URLSearchParams();
  if (scope !== 'all') search.set('scope', scope);
  if (kind) search.set('kind', kind);
  if (status !== 'open') search.set('status', status);
  const text = search.toString();
  return text ? `?${text}` : '';
}

const PAGE_SIZE = 50;

/** 내 승인 대기는 서버가 지금 승인할 수 있는 것만 골라 주므로 상태를 함께 묻지 않는다 */
export function listParamsOf({ scope, kind, status }: ListFilter): Omit<ListOpsApprovalRequestsParams, 'cursor'> {
  const statuses = STATUS_PARAMS[status];
  return {
    ...(kind ? { kind: [kind] } : {}),
    ...(scope === 'awaiting' ? { awaitingMyApproval: true } : statuses ? { status: statuses } : {}),
    ...(scope === 'requested' ? { requestedByMe: true } : {}),
    limit: PAGE_SIZE,
  };
}
