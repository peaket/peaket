'use client';
// 로그인 1단계(이메일·비밀번호). 비밀번호는 이 부품의 상태에만 두고 2단계로 넘어가면 지운다.
// 사람 확인은 서버가 요구하고 이용자가 국외 이전에 동의한 뒤에만 창을 띄우고(ADR-0590), 받은 토큰은 다음 1단계 요청에 한 번만 싣는다(ADR-0519 결정 4, auth-controls §2.3).
import { useRef, useState, type FormEvent } from 'react';
import { browserDeviceId } from '@/shared/lib/device-id';
import { PasswordInput } from '@/shared/ui/PasswordInput';
import { loginTransport } from '../api/login';
import { resendUnlockLink } from '../api/unlock';
import { loginFailureText, loginRetryable, needsHumanCheck, remainingAttemptsText, submitPassword, type LoginFailure } from '../model/login-live';
import { OWNER_CHECK_SENT_TEXT } from '../model/owner-check';
import { resendFailureText } from '../model/unlock-live';
import { HumanCheck, type HumanCheckTrouble } from './HumanCheck';
import { LoginLocked } from './LoginLocked';
import { LoginStepFrame } from './LoginStepFrame';

/** 지금 필요한 사람 확인 하나. round가 바뀌면 창을 새로 띄운다. token은 마친 뒤 보내기 전까지만 있다 */
interface HumanCheckRound {
  round: number;
  token: string | null;
  trouble: HumanCheckTrouble | null;
}

export interface LoginPasswordStepProps {
  /** 2단계에서도 보이고 돌아와도 남으므로 화면이 들고 있다 */
  email: string;
  onEmailChange: (email: string) => void;
  /** 2단계가 만료돼 돌아온 까닭 */
  initialError: string | null;
  hasAgreedHumanCheck: boolean;
  onAgreeHumanCheck: () => void;
  onPassed: (loginStep: string) => void;
  onDone: () => void;
}

export function LoginPasswordStep({ email, onEmailChange, initialError, hasAgreedHumanCheck, onAgreeHumanCheck, onPassed, onDone }: LoginPasswordStepProps) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<LoginFailure | null>(null);
  const [localError, setLocalError] = useState(initialError);
  /** 사람 확인이 필요 없으면 null이고, 창도 외부 스크립트도 싣지 않는다 */
  const [humanCheck, setHumanCheck] = useState<HumanCheckRound | null>(null);
  // 같은 틱에 두 번 눌러도 요청이 둘 나가지 않게 state와 별개로 잠근다
  const inFlight = useRef(false);

  /** 앞 창을 버리고 새로 띄운다. trouble을 주면 창 대신 까닭과 다시 하기를 보인다 */
  function openHumanCheck(trouble: HumanCheckTrouble | null = null) {
    setHumanCheck((now) => ({ round: (now?.round ?? 0) + 1, token: null, trouble }));
  }

  function onHumanCheckToken(token: string) {
    setHumanCheck((now) => now && { ...now, token });
    // 사람 확인을 마치라던 글은 이제 맞지 않다
    setLocalError(null);
    setFailure((now) => (now?.kind === 'human-check' ? null : now));
  }

  async function runPassword(values?: { email: string; password: string }) {
    if (inFlight.current) return;
    const emailValue = (values?.email ?? email).trim();
    const passwordValue = values?.password ?? password;
    if (emailValue === '' || passwordValue === '') {
      setLocalError('업무용 이메일과 비밀번호를 적어 주세요');
      return;
    }
    const humanCheckToken = humanCheck?.token ?? null;
    if (humanCheck && humanCheckToken === null) {
      setLocalError(loginFailureText({ kind: 'human-check' }));
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    setLocalError(null);
    try {
      const deviceId = browserDeviceId();
      const result = await submitPassword(loginTransport, { email: emailValue, password: passwordValue, ...(deviceId === undefined ? {} : { deviceId }), ...(humanCheckToken === null ? {} : { humanCheckToken }) });
      if (result.kind !== 'failed') setHumanCheck(null);
      if (result.kind === 'totp') {
        setPassword('');
        onPassed(result.loginStep);
        return;
      }
      if (result.kind === 'done') {
        onDone();
        return;
      }
      setFailure(result.failure);
      if (!needsHumanCheck(result.failure, humanCheckToken !== null)) setHumanCheck(null);
      else openHumanCheck(result.failure.kind === 'human-check-down' ? 'service-down' : null);
      // 자격 증명이 틀렸거나 단계가 만료되면 비밀번호를 남기지 않는다(다시 넣게 한다)
      if (result.failure.kind === 'credentials' || result.failure.kind === 'step-expired') setPassword('');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function onSubmitPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // 비밀번호 관리자 자동 입력이 React 상태를 거치지 않는 경우에도 값이 빠지지 않게 폼에서 한 번 더 읽는다
    const fd = new FormData(e.currentTarget);
    const nextEmail = String(fd.get('email') ?? '');
    const nextPassword = String(fd.get('password') ?? '');
    onEmailChange(nextEmail);
    setPassword(nextPassword);
    void runPassword({ email: nextEmail, password: nextPassword });
  }

  function leaveLocked() {
    setFailure(null);
    setLocalError(null);
    setPassword('');
  }

  if (failure?.kind === 'locked') return <LoginLocked failure={failure} email={email.trim()} onReset={leaveLocked} />;

  const credentialsBanner = failure?.kind === 'credentials' ? failure : null;
  // 자격 증명 실패는 위 배너가, 사람 확인 서비스 장애는 사람 확인 자리가 알린다
  const isShownElsewhere = failure?.kind === 'credentials' || failure?.kind === 'human-check-down';
  const inlineError = localError ?? (failure && !isShownElsewhere ? loginFailureText(failure) : null);
  return (
    <LoginStepFrame current={1}>
      {credentialsBanner ? (
        <div className="banner banner-danger" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body">
            <span className="banner-title">이메일이나 비밀번호가 맞지 않습니다</span>
            {credentialsBanner.remainingAttempts === null ? null : remainingAttemptsText(credentialsBanner.remainingAttempts)}
          </div>
        </div>
      ) : null}
      {inlineError ? (
        <span className="error-msg" id="login-error" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {inlineError}
        </span>
      ) : null}
      <form className="col" style={{ gap: 16 }} aria-label="1단계 이메일과 비밀번호" aria-busy={busy || undefined} onSubmit={onSubmitPassword}>
        <div className="field">
          <label className="label" htmlFor="s1-email">
            업무용 이메일
          </label>
          <input
            className="input"
            id="s1-email"
            name="email"
            type="email"
            autoComplete="username"
            maxLength={254}
            autoFocus
            value={email}
            readOnly={busy}
            onChange={(e) => onEmailChange(e.target.value)}
            aria-invalid={credentialsBanner || inlineError ? 'true' : undefined}
            aria-describedby={inlineError ? 'login-error' : undefined}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="s1-pw">
            비밀번호
          </label>
          <PasswordInput
            id="s1-pw"
            name="password"
            autoComplete="current-password"
            toggleLabel="비밀번호 보기"
            value={password}
            onChange={setPassword}
            disabled={busy}
            invalid={credentialsBanner !== null}
            describedBy={inlineError ? 's1-pw-h login-error' : 's1-pw-h'}
          />
          <span className="hint" id="s1-pw-h">
            붙여넣기와 비밀번호 관리자 자동 입력을 쓸 수 있습니다
          </span>
        </div>
        {humanCheck ? (
          <HumanCheck
            key={humanCheck.round}
            agreed={hasAgreedHumanCheck}
            onAgree={onAgreeHumanCheck}
            onDecline={() => requestOwnerCheckLink(email)}
            trouble={humanCheck.trouble}
            onToken={onHumanCheckToken}
            onTrouble={(trouble) => setHumanCheck((now) => now && { ...now, token: null, trouble })}
            onAgain={() => openHumanCheck()}
          />
        ) : null}
        <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={busy}>
          {busy ? <span className="spinner" aria-hidden="true" /> : null}
          다음
        </button>
        {busy ? (
          <span className="sr-only" role="status">
            이메일과 비밀번호를 확인하고 있습니다
          </span>
        ) : null}
        {failure && loginRetryable(failure) && !humanCheck ? (
          <button className="btn btn-outline btn-lg btn-block" type="button" disabled={busy} onClick={() => void runPassword()}>
            다시 시도
          </button>
        ) : null}
      </form>
    </LoginStepFrame>
  );
}

/** 사람 확인에 동의하지 않은 사람에게 본인 확인 링크를 보낸다(ADR-0590 결정 3). 계정이 있는지는 알리지 않는다 */
async function requestOwnerCheckLink(email: string): Promise<string> {
  try {
    await resendUnlockLink(email.trim());
    return OWNER_CHECK_SENT_TEXT;
  } catch (e) {
    return resendFailureText(e, Date.now());
  }
}
