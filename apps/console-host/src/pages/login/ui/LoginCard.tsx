// 로그인 카드(1단계 이메일·비밀번호, 2단계 인증 앱 코드). 두 단계가 폼·코드 칸·보내기 버튼을 같은 요소로 함께 쓴다:
// 단계마다 카드를 따로 그리면 그 요소가 새로 만들어져, 보내기 버튼이나 코드 칸에 있던 초점을 잃는다.
import type { FormEvent } from 'react';
import { useLayout } from '@/shared/lib/layout';
import type { EndedReason, LoginFlow } from '../model/use-login-flow';
import { usePasswordSubmit, useTotpSubmit } from '../model/use-login-submit';
import { useUnlockLink } from '../model/use-unlock-link';
import type { useHumanCheck } from './HumanCheck';
import { LoginBrand } from './LoginBrand';
import { CodeField, PasswordFields } from './LoginFields';

const FIRST_STEP_TEXT = '업무용 이메일과 비밀번호를 입력한 뒤 인증 앱의 6자리 코드를 입력합니다.';
const RETURN_TEXT = '다시 로그인하면 보던 화면으로 돌아갑니다.';
const TOTP_TEXT = '휴대폰 인증 앱에 보이는 숫자 6자리를 입력합니다.';
/** 사람 확인에 동의하지 않은 사람(ADR-0590 결정 3). 계정이 있는지는 알리지 않는다 */
const OWNER_CHECK_SENT_TEXT = '계정이 있으면 업무 이메일로 링크를 보냈습니다. 링크에서 인증 앱 코드를 넣은 뒤 30분 안에 이 화면에서 다시 로그인하면 사람 확인을 묻지 않습니다.';

const ENDED: Record<Exclude<EndedReason, 'idle' | 'expired'>, string> = {
  ended: '로그인이 끝났습니다. 비밀번호와 인증 앱 코드로 다시 로그인해 주세요',
  'role-changed': '계정 권한이 바뀌어 로그아웃되었습니다. 다시 로그인해 주세요',
  'password-changed': '비밀번호가 바뀌어 이 기기에서 로그아웃되었습니다. 다시 로그인해 주세요',
  removed: '계정이 삭제되어 로그아웃되었습니다',
};

/** 1단계 카드의 제목·안내·단추 글(d5 §7.1 '유휴 만료'·'세션 종료 안내'). returnName은 돌아갈 화면의 이름이다 */
function firstStepTexts(ended: EndedReason, returnName: string | undefined): { title: string; text: string; submit: string; notice: string | null } {
  if (ended === 'expired') {
    return {
      title: '세션이 끝났습니다',
      text: `1시간 동안 동작이 없어 보안을 위해 세션을 끝냈습니다. 비밀번호와 인증 앱 코드로 다시 로그인${returnName ? `하면 보던 화면(${returnName})으로 돌아갑니다.` : '해 주세요.'}`,
      submit: returnName ? '다시 로그인하고 돌아가기' : '다시 로그인하기',
      notice: null,
    };
  }
  const isReturning = returnName !== undefined && ended !== 'idle' && ended !== 'removed';
  return { title: '운영자 로그인', text: isReturning ? RETURN_TEXT : FIRST_STEP_TEXT, submit: '다음: 인증 앱 코드 입력', notice: ended === 'idle' ? null : ENDED[ended] };
}

export interface LoginCardProps {
  flow: LoginFlow;
  human: ReturnType<typeof useHumanCheck>;
}

export function LoginCard({ flow, human }: LoginCardProps) {
  const isPhone = useLayout() === 'phone';
  const submitPassword = usePasswordSubmit(flow, human);
  const submitTotp = useTotpSubmit(flow);
  const sendOwnerCheck = useUnlockLink(flow, OWNER_CHECK_SENT_TEXT);

  const { entry, enter, ended, busy } = flow;
  const isTotp = flow.stage === 'totp';
  const first = firstStepTexts(ended, flow.returnTo?.name);
  const submitText = isTotp ? '관제 콘솔에 로그인' : first.submit;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void (isTotp ? submitTotp() : submitPassword());
  };

  return (
    <main className="col" id="main-login" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, padding: isPhone ? '24px 16px' : '48px 24px', minHeight: '100vh' }}>
      <section className="card" aria-labelledby="lg-t" style={{ width: '100%', maxWidth: 440, padding: isPhone ? 24 : 32, display: 'flex', flexDirection: 'column', gap: 20, boxShadow: 'var(--shadow-lg)' }}>
        <LoginBrand />
        {first.notice ? (
          <div className="banner banner-info" role="status">
            <i className="ic ic-logout" aria-hidden="true" />
            <div className="banner-body">{first.notice}</div>
          </div>
        ) : null}
        <div className="col" style={{ gap: 6 }}>
          <h1 className="t-xl" id="lg-t">{isTotp ? '운영자 로그인' : first.title}</h1>
          <p className="t-sm muted">{isTotp ? TOTP_TEXT : first.text}</p>
        </div>
        <LoginStepper isTotp={isTotp} />
        {isTotp ? (
          <div className="row t-sm" style={{ gap: 8 }}>
            <i className="ic ic-user ic-16 muted" aria-hidden="true" />
            <span className="fw-b ellipsis">{entry.email}</span>
            <button className="btn btn-text" type="button" onClick={flow.back}>이메일 바꾸기</button>
          </div>
        ) : null}
        <form className="col" style={{ gap: 16 }} onSubmit={onSubmit} aria-busy={busy ? 'true' : undefined}>
          {isTotp ? null : <PasswordFields email={entry.email} password={entry.password} onChange={enter} />}
          {isTotp ? null : human.render({ onDecline: () => void sendOwnerCheck(), declineNote: flow.linkNote })}
          {isTotp || ended === 'expired' ? <CodeField code={entry.code} required={isTotp} onChange={enter} /> : null}
          {flow.problem ? (
            <p className="error-msg" role="alert">
              <i className="ic ic-alert-circle" aria-hidden="true" />
              {flow.problem.text}
            </p>
          ) : null}
          <div className="row" style={{ gap: 8 }}>
            {isTotp ? (
              <button className="btn btn-secondary btn-lg" type="button" onClick={flow.back}>이전 단계</button>
            ) : null}
            <button className="btn btn-primary btn-lg grow" type="submit" aria-disabled={busy ? 'true' : undefined}>
              {busy ? '확인하는 중…' : submitText}
            </button>
          </div>
          {ended !== 'idle' && !isTotp ? (
            <button className="btn btn-text" type="button" onClick={flow.restart}>다른 계정으로 로그인</button>
          ) : null}
        </form>
        <div className="divider" />
        <ul className="col t-xs muted" style={{ gap: 8 }}>
          <li className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
            <i className="ic ic-key ic-14" aria-hidden="true" style={{ marginTop: 1 }} />
            <span>패스키는 인증 앱을 대신하지 않습니다. 위험 명령과 승인을 할 때 한 번 더 확인하는 데 씁니다.</span>
          </li>
          <li className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
            <i className="ic ic-shield ic-14" aria-hidden="true" style={{ marginTop: 1 }} />
            <span>이 화면은 허용된 사내 네트워크와 VPN에서만 열립니다.</span>
          </li>
        </ul>
      </section>
    </main>
  );
}

function LoginStepper({ isTotp }: { isTotp: boolean }) {
  return (
    <nav className="stepper" aria-label="로그인 단계">
      <span className={isTotp ? 'step is-done' : 'step is-current'} aria-current={isTotp ? undefined : 'step'}>
        <span className="step-num">{isTotp ? <i className="ic ic-check" aria-hidden="true" /> : '1'}</span>
        이메일·비밀번호
      </span>
      <span className={`step-line${isTotp ? ' is-done' : ''}`} />
      {' '}
      <span className={isTotp ? 'step is-current' : 'step'} aria-current={isTotp ? 'step' : undefined}>
        <span className="step-num">2</span>
        인증 앱 코드
      </span>
    </nav>
  );
}
