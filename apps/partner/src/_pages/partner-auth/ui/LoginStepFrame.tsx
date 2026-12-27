// 로그인 1·2단계의 틀: 위에 단계 막대, 아래에 비밀번호를 잊었을 때의 안내. 잠금 화면에는 둘 다 없다.
import type { ReactNode } from 'react';
import { LoginStepper } from './AuthFrame';

export function LoginStepFrame({ current, children }: { current: 1 | 2; children: ReactNode }) {
  return (
    <>
      <div className="col" style={{ gap: 20 }}>
        <LoginStepper current={current} />
        {children}
      </div>
      <div className="col" style={{ gap: 16 }}>
        <hr className="divider" />
        <p className="t-sm muted">비밀번호를 잊었으면 PEAKET 운영자에게 재초대를 요청하세요</p>
      </div>
    </>
  );
}
