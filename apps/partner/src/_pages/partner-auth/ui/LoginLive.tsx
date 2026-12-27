'use client';
// SCR-020 파트너 로그인의 실제 판(openapi POST /v1/partner/auth/sessions).
// 1단계(LoginPasswordStep)가 통과하면 서버가 준 loginStep으로 2단계(LoginCodeStep)를 부르고,
// 2단계가 DONE이면 gw-partner가 내린 세션 쿠키를 브라우저가 받은 뒤 파트너 홈(/events)으로 간다. 유휴 시계도 이때 다시 센다(ADR-0505 결정 4).
// 실패는 model/login-live.ts가 계약의 오류 이름만으로 기존 디자인 상태(실패·반복 실패·시간 잠금·보호 잠금)에 모은다.
// 여기에는 두 단계를 오가도 남는 것만 둔다. 비밀번호·코드는 그것을 받는 단계의 상태에만 있다.
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { forgetSession } from '@peaket/api-client/query/session';
import { markSessionTouched } from '@/shared/lib/session-clock';
import { loginDestination, type LoginCodeMode } from '../model/login-live';
import { LoginCodeStep } from './LoginCodeStep';
import { LoginPasswordStep } from './LoginPasswordStep';

type Stage =
  /** error는 2단계가 만료돼 돌아온 까닭이다 */
  | { kind: 'password'; error: string | null }
  | { kind: 'code'; loginStep: string };

export function LoginLive({ next }: { next?: string | null }) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>({ kind: 'password', error: null });
  const [email, setEmail] = useState('');
  const [codeMode, setCodeMode] = useState<LoginCodeMode>('totp');
  /** 사람 확인 도구의 국외 이전 동의. 화면을 새로 열면 다시 묻는다(ADR-0590) */
  const [hasAgreedHumanCheck, setHasAgreedHumanCheck] = useState(false);

  /** 로그인을 마쳤다. 앞 세션에서 받아 둔 값을 버리고 유휴 시계를 다시 센다 */
  function enterConsole() {
    forgetSession();
    markSessionTouched();
    router.replace(loginDestination(next));
  }

  function backToPassword() {
    setCodeMode('totp');
    setStage({ kind: 'password', error: null });
  }

  return (
    <>
      <div className="col" style={{ gap: 4 }}>
        <h1 className="t-xl" id="lg-title">
          파트너 로그인
        </h1>
        <p className="t-sm muted">업무용 이메일, 비밀번호, 인증 앱 코드로 로그인합니다.</p>
      </div>

      {stage.kind === 'password' ? (
        <LoginPasswordStep
          email={email}
          onEmailChange={setEmail}
          initialError={stage.error}
          hasAgreedHumanCheck={hasAgreedHumanCheck}
          onAgreeHumanCheck={() => setHasAgreedHumanCheck(true)}
          onPassed={(loginStep) => setStage({ kind: 'code', loginStep })}
          onDone={enterConsole}
        />
      ) : (
        <LoginCodeStep
          email={email}
          loginStep={stage.loginStep}
          onLoginStep={(loginStep) => setStage({ kind: 'code', loginStep })}
          mode={codeMode}
          onModeChange={setCodeMode}
          onExpired={(error) => setStage({ kind: 'password', error })}
          onBack={backToPassword}
          onDone={enterConsole}
        />
      )}
    </>
  );
}
