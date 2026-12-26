// SCR-064 이 화면을 쓸 수 있는가와 지금 로그인한 관리 계정. 역할은 서버 세션(GET /v1/ops/auth/sessions/me)에서 읽는다.
import { useMemo } from 'react';
import { opsApiAvailable } from '@/shared/api';
import type { OpsSessionResult } from '@/shared/api/session';
import { useOpsSession } from '@/shared/api/session-query';
import { accountProblem, canUseAccounts } from './accounts';

export type AccountsAccess = 'checking' | 'ok' | 'config' | 'login' | 'denied' | 'error';

export interface AccountsActor {
  accountId: string;
  role: string;
}

/** 권한 밖이면 관리 계정 API를 부르지 않는다 */
function accessOf(session: OpsSessionResult | null): AccountsAccess {
  if (!opsApiAvailable()) return 'config';
  if (!session) return 'checking';
  if (session.kind === 'unauthorized') return 'login';
  if (session.kind === 'error') return 'error';
  return canUseAccounts(session.session.role) ? 'ok' : 'denied';
}

export function useAccountsAccess() {
  const { result: session } = useOpsSession();
  const actor = useMemo<AccountsActor | null>(() => (session?.kind === 'session' ? { accountId: session.session.adminAccountId, role: session.session.role } : null), [session]);
  return {
    access: accessOf(session),
    actor,
    errorText: session?.kind === 'error' ? accountProblem({ status: session.status, type: session.type }) : null,
  };
}
