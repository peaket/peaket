// 관리 계정 ID를 사람이 알아보는 글로 바꾼다. 이름을 모르면 ID 전체 대신 끝자리만 적는다.
import { useQuery } from '@tanstack/react-query';
import { opsApiAvailable } from '@/shared/api';
import { useOpsSession } from '@/shared/api/session-query';
import { staffNamesQuery } from '@/shared/api/staff-names-query';

const canReadNames = (role: string | undefined): boolean => role === 'operator' || role === 'commander';

/** 계정 ID → 이름. 내 계정은 역할과 상관없이 '나'다 */
export function useStaffName(): (accountId: string | null | undefined) => string {
  const { result } = useOpsSession();
  const me = result?.kind === 'session' ? result.session : null;
  const { data: names } = useQuery({ ...staffNamesQuery, enabled: canReadNames(me?.role) && opsApiAvailable() });
  return (accountId) => {
    if (!accountId) return '—';
    if (accountId === me?.adminAccountId) return '나';
    return names?.get(accountId) || `계정 …${accountId.slice(-6)}`;
  };
}

export function StaffName({ accountId }: { accountId: string | null | undefined }) {
  const nameOf = useStaffName();
  return <span title={accountId ?? undefined}>{nameOf(accountId)}</span>;
}
