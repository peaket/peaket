'use client';
// 파트너 로그아웃(ADR-0508 결정 4). 묻지 않고 서버 세션을 끝내고, 끝난 것을 확인했을 때만 로그인 화면으로 간다.
import { useRef, useState } from 'react';
import { endSessionInOtherTabs } from '@peaket/api-client/query/session';
import { routes } from '@/shared/config/routes';
import { forgetSessionTouched } from '@/shared/lib/session-clock';

export type LogoutStatus = 'idle' | 'pending' | 'failed' | 'done';

/** 지우는 코드를 받지 못해도 로그아웃은 이어 간다. 남은 초안은 그 계정으로 다시 로그인할 때만 보이고 7일 뒤 지워진다 */
async function clearDrafts(accountKey: string): Promise<void> {
  try {
    const { clearAccountDrafts } = await import('@/features/partner-draft');
    await clearAccountDrafts(accountKey);
  } catch {
    // 위 까닭으로 넘어간다
  }
}

/** 204와 401(이미 끝난 세션)이면 끝난 것이다. 그 밖은 던진다 */
async function endServerSession(): Promise<void> {
  const { partnerApi, OPERATIONS } = await import('@/shared/api');
  try {
    await partnerApi().request(OPERATIONS.deleteMyPartnerAuthSession);
  } catch (e) {
    if ((e as { status?: unknown } | null)?.status !== 401) throw e;
  }
}

/** accountKey는 이 브라우저에 둔 그 계정의 초안을 지우는 데 쓴다(ADR-0607 결정 2) */
export function useLogout(accountKey: string | null): { status: LogoutStatus; onLogout: () => void } {
  const [status, setStatus] = useState<LogoutStatus>('idle');
  const sending = useRef(false);

  const onLogout = () => {
    if (sending.current) return;
    sending.current = true;
    setStatus('pending');
    endServerSession().then(
      async () => {
        if (accountKey !== null) await clearDrafts(accountKey);
        // 화면을 떠날 때까지 sending을 풀지 않는다(다시 눌러도 한 번만 간다)
        setStatus('done');
        forgetSessionTouched();
        endSessionInOtherTabs();
        window.location.replace(routes.login());
      },
      () => {
        sending.current = false;
        setStatus('failed');
      },
    );
  };

  return { status, onLogout };
}
