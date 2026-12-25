// SCR-028 운영자 로그인 연결 화면(/login, FR-028, POL-020). 보드(SCR-028-d·t·m)는 ?state= 미리보기에서만 쓰고,
// 실제 경로는 이 화면이 openapi POST /v1/ops/auth/sessions 두 단계와 GET /v1/ops/auth/sessions/me를 부른다.
// 실패·잠금·역할 없음·세션 종료는 보드의 상태 이름과 같은 카드로 옮긴다(계약에 있는 코드만, model/login.ts).
// 비밀번호·loginStep·인증 앱 코드는 이 화면의 상태로만 두고 저장소·주소에 남기지 않는다(ASVS 3.3.4, frontend §4.1).
import { envLabelOf } from '@/shared/lib/console-env';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useHostStore } from '@/features/preview-host';
import { ensureConsoleApi } from '@/shared/api';
import { endOpsSession } from '@/shared/api/session';
import { browserDeviceId } from '@/shared/lib/device-id';
import { useLayout } from '@/shared/lib/layout';
import { isForeignDocument, openDocument } from '@/shared/lib/login-document';
import { useDocumentTitle } from '@/shared/lib/title';
import { completeLogin, LOGIN_MESSAGES, submitPassword, type LoginFailure } from '../model/login';
import { unlockLinkProblem } from '../model/unlock';
import { useHumanCheck } from './HumanCheck';

type Stage = 'password' | 'totp' | 'locked' | 'protected' | 'no-role';
type Ended = 'idle' | 'expired' | 'role-changed' | 'password-changed' | 'removed';

const ENDED: Record<Exclude<Ended, 'idle'>, { text: string; sub: string }> = {
  expired: {
    text: '1시간 동안 동작이 없어 보안을 위해 세션을 끝냈습니다. 비밀번호와 인증 앱 코드로 다시 로그인하면 보던 화면(내 계정)으로 돌아갑니다.',
    sub: '다시 로그인하면 보던 화면으로 돌아갑니다.',
  },
  'role-changed': { text: '계정 권한이 바뀌어 로그아웃되었습니다. 다시 로그인해 주세요', sub: '다시 로그인하면 보던 화면으로 돌아갑니다.' },
  'password-changed': { text: '비밀번호가 바뀌어 이 기기에서 로그아웃되었습니다. 다시 로그인해 주세요', sub: '다시 로그인하면 보던 화면으로 돌아갑니다.' },
  removed: { text: '계정이 삭제되어 로그아웃되었습니다', sub: '업무용 이메일과 비밀번호를 입력한 뒤 인증 앱의 6자리 코드를 입력합니다.' },
};

/** ?notice=(세션 종료 안내·역할 없음)는 /me·셸이 401·역할 없음일 때 되돌려 보내는 값이다. 미리보기 ?state=와 섞지 않는다 */
function initialOf(notice: string | null): { stage: Stage; ended: Ended } {
  switch (notice) {
    case 'expired':
      return { stage: 'password', ended: 'expired' };
    case 'role-changed':
      return { stage: 'password', ended: 'role-changed' };
    case 'password-changed':
      return { stage: 'password', ended: 'password-changed' };
    case 'removed':
      return { stage: 'password', ended: 'removed' };
    case 'no-role':
      return { stage: 'no-role', ended: 'idle' };
    default:
      return { stage: 'password', ended: 'idle' };
  }
}

/** 로그인·TOTP 밖의 상태 카드(잠금·보호 잠금·역할 없음). 보드 SCR-028의 같은 이름 상태를 옮긴 카드 */
function StateCard({ tone, title, message, children }: { tone: 'danger' | 'warning'; title: string; message: string; children?: ReactNode }) {
  return (
    <main className="col" id="main-login" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, padding: '48px 24px' }}>
      <section className="card" role="alert" aria-labelledby="st-t" style={{ width: '100%', maxWidth: 440, padding: 32, display: 'flex', flexDirection: 'column', gap: 20, boxShadow: 'var(--shadow-lg)' }}>
        <Brand />
        <div className="state" style={{ padding: '12px 0 0', gap: 14 }}>
          <span className={`state-icon is-${tone}`}>
            <i className={tone === 'warning' ? 'ic ic-user' : 'ic ic-lock'} aria-hidden="true" />
          </span>
          <h1 className="t-xl" id="st-t">{title}</h1>
          <p className="t-sm muted">{message}</p>
        </div>
        {children}
      </section>
    </main>
  );
}

function Brand() {
  return (
    <div className="row between">
      <span className="logo logo-sm">
        <i className="logo-mark" aria-hidden="true" />
        PEAKET
      </span>
      <span className="row" style={{ gap: 6 }}>
        <span className="badge badge-inverse">관제</span>
        <span className="badge badge-outline">{envLabelOf(__CONSOLE_ENV__, __PREVIEW__).label}</span>
      </span>
    </div>
  );
}

const RESENT_TEXT = '잠긴 계정이면 업무 이메일로 새 해제 링크를 보냈습니다. 30분 동안 한 번 쓸 수 있고 앞서 받은 링크는 쓸 수 없습니다.';
/** 사람 확인에 동의하지 않은 사람(ADR-0590 결정 3). 계정이 있는지는 알리지 않는다 */
const OWNER_CHECK_SENT_TEXT = '계정이 있으면 업무 이메일로 링크를 보냈습니다. 링크에서 인증 앱 코드를 넣은 뒤 30분 안에 이 화면에서 다시 로그인하면 사람 확인을 묻지 않습니다.';

export function ConnectedLogin() {
  const layout = useLayout();
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const [first] = useState(() => initialOf(sp.get('notice')));
  const [stage, setStage] = useState<Stage>(first.stage);
  const [ended, setEnded] = useState<Ended>(first.ended);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [loginStep, setLoginStep] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryAfter, setRetryAfter] = useState<number | null>(null);
  const [unlockNote, setUnlockNote] = useState<string | null>(null);
  const setSession = useHostStore((s) => s.setSession);
  const human = useHumanCheck();
  useDocumentTitle('운영자 로그인');

  // 다른 화면에서 앱 안 이동으로 왔으면 문서를 새로 연다. 로그인 문서만 사람 확인 도구를 띄울 수 있는 CSP를 받는다(ADR-0590)
  useEffect(() => {
    if (isForeignDocument()) openDocument(`${window.location.pathname}${window.location.search}`);
  }, []);

  const clearInputs = () => {
    setPassword('');
    setCode('');
    setLoginStep('');
    setError(null);
    setRetryAfter(null);
    human.clear();
  };

  const back = () => {
    setUnlockNote(null);
    setStage('password');
    setEnded('idle');
    clearInputs();
  };

  /** 잠금·역할 없음 카드에서 처음 로그인 카드로. 주소의 ?notice= 안내도 지운다 */
  const restart = () => {
    back();
    navigate('/login', { replace: true });
  };

  /** 실패를 보드 상태 이름으로 옮긴다. 단계 안의 실패는 같은 카드에 문구만 남긴다 */
  const handleFailure = (f: LoginFailure) => {
    setError(f.message);
    setRetryAfter(f.retryAfterSeconds ?? null);
    if (f.state === '반복 실패·시간 잠금') {
      setUnlockNote(null);
      setStage('locked');
      return;
    }
    if (f.state === '보호 잠금') {
      setStage('protected');
      return;
    }
    if (f.state === '역할 없음') {
      setStage('no-role');
      return;
    }
    if (f.state === '유휴 만료') {
      // 배너가 세션이 끝난 까닭을 설명하므로 인라인 오류는 지운다
      setError(null);
      setEnded('expired');
      setStage('password');
      setLoginStep('');
      return;
    }
    // 처음부터 다시(loginStep 만료)면 1단계로 돌린다. 코드만 틀린 것은 TOTP 카드에 머문다
    if (f.state === '로그인' && stage === 'totp') {
      setStage('password');
      setLoginStep('');
    }
  };

  const finish = async (step: string, withCode: string) => {
    const r = await completeLogin(
      { loginStep: step, code: withCode, email },
      { setSession, navigate: openDocument },
    );
    if (r.kind === 'fail') handleFailure(r);
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (stage === 'totp') {
      if (code.trim() === '') {
        setError('인증 앱의 6자리 코드를 입력해 주세요');
        return;
      }
      setBusy(true);
      setError(null);
      try {
        await finish(loginStep, code);
      } finally {
        setBusy(false);
      }
      return;
    }
    if (email.trim() === '' || password === '') {
      setError('업무용 이메일과 비밀번호를 입력해 주세요');
      return;
    }
    if (human.isPending) {
      setError(LOGIN_MESSAGES.humanCheck);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await submitPassword({ email, password, deviceId: browserDeviceId(), ...(human.token === null ? {} : { humanCheckToken: human.token }) });
      if (r.kind === 'fail') {
        handleFailure(r);
        human.afterFailure(r);
        return;
      }
      human.clear();
      // 만료 카드에서 코드까지 넣었으면 두 단계를 한 번에 마친다. 아니면 보드처럼 TOTP 카드로 넘어간다
      if (ended === 'expired' && code.trim() !== '') {
        await finish(r.loginStep, code);
        return;
      }
      setLoginStep(r.loginStep);
      setPassword('');
      setStage('totp');
    } finally {
      setBusy(false);
    }
  };

  /** 해제 링크를 업무 이메일로 다시 보낸다. 보냈는지는 서버가 알리지 않는다(auth-controls §3.3). sentText는 받은 사람이 이어서 할 일이다 */
  const resendUnlock = async (sentText = RESENT_TEXT) => {
    if (busy || email.trim() === '') return;
    setBusy(true);
    setUnlockNote(null);
    try {
      if (!ensureConsoleApi()) throw new Error('config');
      const { createOpsAuthUnlockLink } = await import('@peaket/api-client/endpoints/ops');
      await createOpsAuthUnlockLink({ email: email.trim() });
      setUnlockNote(sentText);
    } catch (e) {
      setUnlockNote(unlockLinkProblem(e, Date.now()));
    } finally {
      setBusy(false);
    }
  };

  /** 역할 없음 카드의 로그아웃: 서버 세션도 끝내고 처음 로그인 카드로 */
  const logout = async () => {
    setBusy(true);
    try {
      await endOpsSession();
      setSession(null);
      restart();
    } finally {
      setBusy(false);
    }
  };

  if (stage === 'locked') {
    // 남은 시간이 있으면 이 브라우저만 막힌 것이라 해제 링크로 풀리지 않는다. 없으면 계정이 잠긴 것이다(ADR-0571)
    const here = retryAfter !== null && retryAfter > 0;
    const wait = here ? ` ${retryAfter >= 60 ? `약 ${Math.ceil(retryAfter / 60)}분` : `${retryAfter}초`} 뒤에 다시 시도할 수 있습니다.` : '';
    return (
      <StateCard tone="danger" title={here ? '잠시 뒤 다시 로그인하세요' : '계정이 잠겼습니다'} message={`${error ?? LOGIN_MESSAGES.lockedTimed}${wait}`}>
        {here ? null : (
          <button className="btn btn-outline btn-lg btn-block" type="button" aria-disabled={busy ? 'true' : undefined} onClick={() => void resendUnlock()}>
            해제 링크 다시 받기
          </button>
        )}
        {unlockNote ? <p className="t-sm" role="status">{unlockNote}</p> : null}
        <button className="btn btn-secondary btn-lg btn-block" type="button" onClick={restart}>다른 계정으로 로그인</button>
      </StateCard>
    );
  }
  if (stage === 'protected') {
    return (
      <StateCard tone="danger" title="계정이 잠겼습니다" message={error ?? LOGIN_MESSAGES.lockedProtect}>
        <button className="btn btn-secondary btn-lg btn-block" type="button" onClick={restart}>다른 계정으로 로그인</button>
      </StateCard>
    );
  }
  if (stage === 'no-role') {
    return (
      <StateCard tone="warning" title="관제 역할이 없는 계정입니다" message={error ?? LOGIN_MESSAGES.noRole}>
        <button className="btn btn-secondary btn-lg btn-block" type="button" aria-disabled={busy ? 'true' : undefined} onClick={logout}>
          <i className="ic ic-logout" aria-hidden="true" />
          로그아웃
        </button>
      </StateCard>
    );
  }

  const notice = ended !== 'idle' ? ENDED[ended] : null;
  const isTotp = stage === 'totp';
  return (
    <main className="col" id="main-login" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, padding: layout === 'phone' ? '24px 16px' : '48px 24px', minHeight: '100vh' }}>
      <section className="card" aria-labelledby="lg-t" style={{ width: '100%', maxWidth: 440, padding: layout === 'phone' ? 24 : 32, display: 'flex', flexDirection: 'column', gap: 20, boxShadow: 'var(--shadow-lg)' }}>
        <Brand />
        {notice ? (
          <div className="banner banner-info" role="status">
            <i className="ic ic-logout" aria-hidden="true" />
            <div className="banner-body">{notice.text}</div>
          </div>
        ) : null}
        <div className="col" style={{ gap: 6 }}>
          <h1 className="t-xl" id="lg-t">운영자 로그인</h1>
          <p className="t-sm muted">{isTotp ? '휴대폰 인증 앱에 보이는 숫자 6자리를 입력합니다.' : (notice?.sub ?? '업무용 이메일과 비밀번호를 입력한 뒤 인증 앱의 6자리 코드를 입력합니다.')}</p>
        </div>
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
        {isTotp ? (
          <div className="row t-sm" style={{ gap: 8 }}>
            <i className="ic ic-user ic-16 muted" aria-hidden="true" />
            <span className="fw-b ellipsis">{email}</span>
            <button className="btn btn-text" type="button" onClick={back}>이메일 바꾸기</button>
          </div>
        ) : null}
        <form className="col" style={{ gap: 16 }} onSubmit={onSubmit} aria-busy={busy ? 'true' : undefined}>
          {!isTotp ? (
            <>
              <div className="field">
                <label className="label" htmlFor="lg-email">업무용 이메일</label>
                <input
                  className="input"
                  id="lg-email"
                  type="email"
                  inputMode="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="field">
                <label className="label" htmlFor="lg-pw">비밀번호</label>
                <input
                  className="input"
                  id="lg-pw"
                  type="password"
                  autoComplete="current-password"
                  required
                  aria-describedby="lg-pw-h"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <span className="hint" id="lg-pw-h">15자 이상입니다. 비밀번호 관리자의 자동 입력과 붙여넣기를 쓸 수 있습니다.</span>
              </div>
            </>
          ) : null}
          {isTotp ? null : human.render({ onDecline: () => void resendUnlock(OWNER_CHECK_SENT_TEXT), declineNote: unlockNote })}
          {isTotp || ended === 'expired' ? (
            <div className="field">
              <label className="label" htmlFor="tp-otp">인증 앱의 6자리 코드</label>
              <input
                className="otp-input is-focus"
                id="tp-otp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={32}
                required={isTotp}
                aria-describedby="tp-h"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
              <span className="hint" id="tp-h">휴대폰을 쓸 수 없으면 계정을 만들 때 받은 복구 코드로 로그인합니다.</span>
            </div>
          ) : null}
          {error ? (
            <p className="error-msg" role="alert">
              <i className="ic ic-alert-circle" aria-hidden="true" />
              {error}
            </p>
          ) : null}
          <div className="row" style={{ gap: 8 }}>
            {isTotp ? (
              <button className="btn btn-secondary btn-lg" type="button" onClick={back}>이전 단계</button>
            ) : null}
            <button className="btn btn-primary btn-lg grow" type="submit" aria-disabled={busy ? 'true' : undefined}>
              {isTotp ? '관제 콘솔에 로그인' : '다음: 인증 앱 코드 입력'}
            </button>
          </div>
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
