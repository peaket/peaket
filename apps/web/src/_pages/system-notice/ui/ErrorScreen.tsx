'use client';
// SCR-059 시스템 안내 '500'(d5 §5.33, 보드 SCR-059 '500'). 묶음별 error.tsx가 쓴다.
// 문구는 일반 안내만 쓰고 error.message·digest를 화면에 내지 않는다(ASVS 16.5.1, docs/api/guidelines.md §2).
import { useEffect } from 'react';
import { AppShell } from '@/widgets/app-shell';
import { ServerErrorCard, SystemNoticeMain } from './ServerErrorCard';

export function ErrorScreen({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // 오류 경계가 잡은 오류는 창의 error 사건이 되지 않아 오류 수집이 보지 못한다(ADR-0663). digest가 있으면 서버에서 난 오류라 서버가 보낸다
  useEffect(() => {
    if (!error.digest) reportError(error);
  }, [error]);
  return (
    <AppShell>
      <SystemNoticeMain>
        <ServerErrorCard onRetry={() => reset()} />
      </SystemNoticeMain>
    </AppShell>
  );
}
