import { consoleRoleLabel } from '@peaket/ds/console-roles';
import { useStaffName } from '@/features/staff-name';
import type { ApprovalView } from '../model/live';

/** 요청자 '이름(역할)'. 시스템이 만든 업무에는 계정이 없다 */
export function Requester({ view }: { view: Pick<ApprovalView, 'requestedBy'> }) {
  const nameOf = useStaffName();
  const { role, displayName, adminAccountId } = view.requestedBy;
  return <>{role === 'system' ? '시스템' : `${displayName ?? nameOf(adminAccountId)}(${consoleRoleLabel(role) ?? '역할 확인 필요'})`}</>;
}
