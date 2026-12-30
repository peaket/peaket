'use client';
// (console) 묶음의 오류 경계(Next.js error.tsx는 클라이언트 부품이어야 한다). 셸 안 본문만 그린다(SCR-059 500 변형).
// 오류 내용(메시지·digest)은 화면에 보이지 않는다(d5 §5.33, ASVS 16.5.1).
import { useEffect } from 'react';
import { NoticeBody } from './NoticeBody';

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // 오류 경계가 잡은 오류는 창의 error 사건이 되지 않아 오류 수집이 보지 못한다(ADR-0663). digest가 있으면 서버에서 난 오류라 서버가 보낸다
  useEffect(() => {
    if (!error.digest) reportError(error);
  }, [error]);
  return <NoticeBody kind="error" onRetry={reset} />;
}
