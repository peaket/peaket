// SCR-064 commander 역할 변경이 다른 commander의 승인을 기다리는가(d5 §7.12 'commander 역할 승인 대기', POL-038 ⑨).
// 요청한 사람과 화면을 새로 고친 것에 상관없이 보이게 승인 업무(GET /v1/ops/approval-requests)에서 읽는다. targetRef가 계정 ID다.
import { useQuery } from '@tanstack/react-query';
import { approvalsQuery } from '@/shared/api/approvals-query';
import { isAccountRole, type AccountRole } from './accounts';

const WAITING = approvalsQuery({ kind: ['COMMANDER_ROLE_CHANGE'], status: ['REQUESTED', 'PENDING_APPROVAL', 'ESCALATED'], limit: 100 });

export interface PendingRoleChange {
  approvalId: string;
  requestedRole: AccountRole | null;
}

/** 운영자·CS 계정의 역할은 commander만 바꾸므로 그때만 묻는다 */
export function usePendingRoleChange(accountId: string, enabled: boolean): PendingRoleChange | null {
  const { data } = useQuery({ ...WAITING, enabled });
  const found = data?.items?.find((a) => a.targetRef === accountId);
  if (!found?.approvalId) return null;
  return { approvalId: found.approvalId, requestedRole: isAccountRole(found.requestedRole) ? found.requestedRole : null };
}
