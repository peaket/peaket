'use client';
// 로그인 2단계(인증 앱 코드나 복구 코드, F-07-13 T2). 코드는 이 부품의 상태에만 두고 성공하거나 틀리면 지운다.
// 단계 토큰(loginStep)은 화면이 들고 있다가 1단계로 돌아가면 버린다.
import { OTPInput } from '@peaket/ds/OTPField';
import { useRef, useState, type FormEvent } from 'react';
import { loginTransport } from '../api/login';
import { loginCodeValid, loginFailureText, loginRetryable, submitCode, type LoginCodeMode, type LoginFailure } from '../model/login-live';
import { LoginLocked } from './LoginLocked';
import { LoginStepFrame } from './LoginStepFrame';

export interface LoginCodeStepProps {
  email: string;
  loginStep: string;
  onLoginStep: (loginStep: string) => void;
  /** 단계가 만료돼 다시 로그인해도 고른 방식이 남으므로 화면이 들고 있다 */
  mode: LoginCodeMode;
  onModeChange: (mode: LoginCodeMode) => void;
  /** 단계 토큰이 만료됐다. 1단계에 보일 까닭을 준다 */
  onExpired: (reason: string) => void;
  onBack: () => void;
  onDone: () => void;
}

export function LoginCodeStep({ email, loginStep, onLoginStep, mode, onModeChange, onExpired, onBack, onDone }: LoginCodeStepProps) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<LoginFailure | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  // 같은 틱에 두 번 눌러도 요청이 둘 나가지 않게 state와 별개로 잠근다
  const inFlight = useRef(false);
  const isRecovery = mode === 'recovery';

  async function runCode(value?: string) {
    if (inFlight.current) return;
    const codeValue = (value ?? code).replace(/\s/g, '');
    if (!loginCodeValid(codeValue, mode)) {
      setLocalError(isRecovery ? '복구 코드 16자를 적어 주세요' : '인증 앱의 6자리 코드를 적어 주세요');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    setLocalError(null);
    try {
      const result = await submitCode(loginTransport, { loginStep, code: codeValue });
      if (result.kind === 'done') {
        setCode('');
        onDone();
        return;
      }
      if (result.kind === 'totp') {
        // 서버는 2단계에 TOTP를 다시 주지 않는다(계약). 방어적으로 단계만 새로 받아 둔다
        onLoginStep(result.loginStep);
        return;
      }
      if (result.failure.kind === 'step-expired') {
        onExpired(loginFailureText(result.failure));
        return;
      }
      setFailure(result.failure);
      if (result.failure.kind === 'code') setCode('');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function onSubmitCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const nextCode = String(fd.get('code') ?? '');
    setCode(nextCode);
    void runCode(nextCode);
  }

  function switchMode() {
    onModeChange(isRecovery ? 'totp' : 'recovery');
    setCode('');
    setFailure(null);
    setLocalError(null);
  }

  if (failure?.kind === 'locked') return <LoginLocked failure={failure} email={email.trim()} onReset={onBack} />;

  // 두 갈래는 1단계의 답이라 여기에는 글이 없다
  const isStepOneFailure = failure?.kind === 'credentials' || failure?.kind === 'human-check-down';
  const inlineError = localError ?? (failure && !isStepOneFailure ? loginFailureText(failure, mode) : null);
  return (
    <LoginStepFrame current={2}>
      <p className="t-sm muted">
        <span className="fw-b" style={{ color: 'var(--text)' }}>
          {email}
        </span>{' '}
        {isRecovery ? '계정입니다. 보관해 둔 복구 코드를 여세요.' : '계정입니다. 휴대폰의 인증 앱을 여세요.'}
      </p>
      {inlineError ? (
        <span className="error-msg" id="login-error" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {inlineError}
        </span>
      ) : null}
      <form className="col" style={{ gap: 16 }} aria-label={isRecovery ? '2단계 복구 코드' : '2단계 인증 앱 코드'} aria-busy={busy || undefined} onSubmit={onSubmitCode}>
        <div className="field">
          {isRecovery ? (
            <>
              <label className="label" htmlFor="s2-recovery">
                복구 코드
              </label>
              <input
                className="input mono"
                id="s2-recovery"
                name="code"
                type="text"
                autoComplete="off"
                spellCheck={false}
                maxLength={19}
                autoFocus
                value={code}
                readOnly={busy}
                placeholder="XXXX-XXXX-XXXX-XXXX"
                onChange={(e) => setCode(e.target.value)}
                aria-invalid={failure?.kind === 'code' || inlineError ? 'true' : undefined}
                aria-describedby={inlineError ? 's2-recovery-h login-error' : 's2-recovery-h'}
              />
              <span className="hint" id="s2-recovery-h">
                복구 코드 하나는 한 번만 쓸 수 있습니다
              </span>
            </>
          ) : (
            <>
              <label className="label" htmlFor="s2-otp">
                인증 앱의 6자리 코드
              </label>
              <OTPInput
                id="s2-otp"
                name="code"
                autoFocus
                value={code}
                readOnly={busy}
                onChange={(e) => setCode(e.target.value)}
                aria-invalid={failure?.kind === 'code' || inlineError ? 'true' : undefined}
                aria-describedby={inlineError ? 's2-otp-h login-error' : 's2-otp-h'}
              />
              <span className="hint" id="s2-otp-h">
                인증 앱에 보이는 숫자를 적거나 붙여넣으세요
              </span>
            </>
          )}
        </div>
        <button
          className="link-more"
          type="button"
          style={{ alignSelf: 'flex-start', background: 'transparent', border: 0, padding: 0, cursor: 'pointer' }}
          disabled={busy}
          onClick={switchMode}
        >
          {isRecovery ? '인증 앱 코드로 로그인' : '복구 코드로 로그인'}
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </button>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-outline btn-lg" type="button" disabled={busy} onClick={onBack}>
            이전
          </button>
          <button className="btn btn-primary btn-lg grow" type="submit" disabled={busy}>
            {busy ? <span className="spinner" aria-hidden="true" /> : null}
            로그인
          </button>
        </div>
        {busy ? (
          <span className="sr-only" role="status">
            {isRecovery ? '복구 코드를 확인하고 있습니다' : '인증 앱 코드를 확인하고 있습니다'}
          </span>
        ) : null}
        {failure && loginRetryable(failure) ? (
          <button className="btn btn-outline btn-lg btn-block" type="button" disabled={busy} onClick={() => void runCode()}>
            다시 시도
          </button>
        ) : null}
      </form>
    </LoginStepFrame>
  );
}
