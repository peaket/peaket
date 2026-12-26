// 내 계정(/me)의 보안 설정·로그인한 기기 자리(실제 화면, SCR-028). 보드의 값(비밀번호 변경일·복구 코드 8개·기기 둘)은 견본이라 그리지 않는다.
// 비밀번호·인증 앱·복구 코드·기기는 따로 받는다. 이 파일은 로그인 화면과 같은 덩어리(scr-028)라, 여기 두면 로그인의 첫 JS가 커진다.
import { lazy, Suspense } from 'react';
import { PasskeySection } from './PasskeySection';

const AccountSecurity = lazy(() => import(/* webpackChunkName: "scr-028-security" */ './AccountSecurity').then((m) => ({ default: m.AccountSecurity })));

export function ConnectedSecurity({ padding, role }: { padding: 'pad' | 'pad-lg'; role: string }) {
  return (
    <section className={`card ${padding} col`} style={{ gap: 20 }} aria-labelledby="me-sec">
      <h2 className="t-lg" id="me-sec">
        보안 설정과 로그인한 기기
      </h2>
      <PasskeySection role={role} />
      <Suspense
        fallback={
          <p className="t-sm muted" role="status">
            보안 설정을 불러오는 중입니다…
          </p>
        }
      >
        <AccountSecurity />
      </Suspense>
    </section>
  );
}
