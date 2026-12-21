'use client';
// SCR-020 파트너 로그인의 실제 판(openapi POST /v1/partner/auth/sessions).
// 1단계(이메일·비밀번호)가 통과하면 서버가 준 loginStep으로 2단계(TOTP)를 부르고,
// 2단계가 DONE이면 gw-partner가 내린 세션 쿠키를 브라우저가 받은 뒤 파트너 홈(/events)으로 간다. 유휴 시계도 이때 다시 센다(ADR-0505 결정 4).
// 실패는 model/login-live.ts가 계약의 오류 이름만으로 기존 디자인 상태(실패·반복 실패·시간 잠금·보호 잠금)에 모은다.
// 목업 값을 쓰지 않는다: 이메일은 사용자가 넣고, 비밀번호·코드는 이 부품의 상태에만 둔다(성공하면 지운다).
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { createPartnerLoginSession } from '@/shared/api/partner-live';
import { markSessionTouched } from '@/shared/lib/session-clock';
import {
  loginDestination,
  loginFailureText,
  loginCodeValid,
  loginRetryable,
  loginViewStateOf,
  lockedBodyOf,
  lockedTitleOf,
  remainingAttemptsText,
  submitCode,
  submitPassword,
  type LoginCodeMode,
  type LoginFailure,
  type LoginTransport,
} from '../model/login-live';
import { LoginStepper, ResultBlock } from './AuthFrame';
import { PasswordInput } from './PasswordInput';

const transport: LoginTransport = { createSession: createPartnerLoginSession };

export function LoginLive({ next }: { next?: string | null }) {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeMode, setCodeMode] = useState<LoginCodeMode>('totp');
  const [loginStep, setLoginStep] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<LoginFailure | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  // 같은 틱에 두 번 눌러도 요청이 둘 나가지 않게 state와 별개로 잠근다
  const inFlight = useRef(false);

  const view = failure ? loginViewStateOf(failure) : null;
  const locked = failure?.kind === 'locked' ? failure : null;
  const repeated = view === '반복 실패';
  const credentialsBanner = failure?.kind === 'credentials' ? failure : null;
  const inlineError =
    localError ??
    (failure && failure.kind !== 'credentials' && failure.kind !== 'locked' ? loginFailureText(failure, codeMode) : null);

  function clearStepTwo() {
    setStep(1);
    setLoginStep('');
    setCode('');
    setCodeMode('totp');
    setFailure(null);
    setLocalError(null);
  }

  function backToStepOne() {
    clearStepTwo();
    setPassword('');
  }

  async function runPassword(values?: { email: string; password: string }) {
    if (inFlight.current) return;
    const emailValue = (values?.email ?? email).trim();
    const passwordValue = values?.password ?? password;
    if (emailValue === '' || passwordValue === '') {
      setLocalError('업무용 이메일과 비밀번호를 적어 주세요');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    setLocalError(null);
    try {
      const result = await submitPassword(transport, { email: emailValue, password: passwordValue });
      if (result.kind === 'totp') {
        setLoginStep(result.loginStep);
        setPassword('');
        setCode('');
        setStep(2);
        return;
      }
      if (result.kind === 'done') {
        markSessionTouched();
        router.replace(loginDestination(next));
        return;
      }
      setFailure(result.failure);
      // 자격 증명이 틀렸거나 단계가 만료되면 비밀번호를 남기지 않는다(다시 넣게 한다)
      if (result.failure.kind === 'credentials' || result.failure.kind === 'step-expired') setPassword('');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function runCode(value?: string) {
    if (inFlight.current) return;
    if (loginStep === '') {
      clearStepTwo();
      setLocalError('로그인 단계가 만료되었습니다. 처음부터 다시 로그인해 주세요');
      return;
    }
    const codeValue = (value ?? code).replace(/\s/g, '');
    if (!loginCodeValid(codeValue, codeMode)) {
      setLocalError(codeMode === 'recovery' ? '복구 코드 16자를 적어 주세요' : '인증 앱의 6자리 코드를 적어 주세요');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    setLocalError(null);
    try {
      const result = await submitCode(transport, { loginStep, code: codeValue });
      if (result.kind === 'done') {
        setCode('');
        markSessionTouched();
        router.replace(loginDestination(next));
        return;
      }
      if (result.kind === 'totp') {
        // 서버는 2단계에 TOTP를 다시 주지 않는다(계약). 방어적으로 단계만 새로 받아 둔다
        setLoginStep(result.loginStep);
        return;
      }
      setFailure(result.failure);
      if (result.failure.kind === 'code') setCode('');
      if (result.failure.kind === 'step-expired') {
        setStep(1);
        setLoginStep('');
        setCode('');
        setFailure(null);
        setLocalError(loginFailureText(result.failure));
      }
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
    setEmail(nextEmail);
    setPassword(nextPassword);
    void runPassword({ email: nextEmail, password: nextPassword });
  }

  function onSubmitCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const nextCode = String(fd.get('code') ?? '');
    setCode(nextCode);
    void runCode(nextCode);
  }

  return (
    <>
      <div className="col" style={{ gap: 4 }}>
        <h1 className="t-xl" id="lg-title">
          파트너 로그인
        </h1>
        <p className="t-sm muted">업무용 이메일, 비밀번호, 인증 앱 코드로 로그인합니다.</p>
      </div>

      {locked ? (
        <LockedBlock failure={locked} onReset={backToStepOne} />
      ) : step === 1 ? (
        <div className="col" style={{ gap: 20 }}>
          <LoginStepper current={1} />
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
                onChange={(e) => setEmail(e.target.value)}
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
            {repeated ? <HumanCheckSlot /> : null}
            <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={busy}>
              {busy ? <span className="spinner" aria-hidden="true" /> : null}
              다음
            </button>
            {busy ? (
              <span className="sr-only" role="status">
                이메일과 비밀번호를 확인하고 있습니다
              </span>
            ) : null}
            {failure && loginRetryable(failure) ? (
              <button className="btn btn-outline btn-lg btn-block" type="button" disabled={busy} onClick={() => void runPassword()}>
                다시 시도
              </button>
            ) : null}
          </form>
        </div>
      ) : (
        <div className="col" style={{ gap: 20 }}>
          <LoginStepper current={2} />
          <p className="t-sm muted">
            <span className="fw-b" style={{ color: 'var(--text)' }}>
              {email}
            </span>{' '}
            {codeMode === 'recovery' ? '계정입니다. 보관해 둔 복구 코드를 여세요.' : '계정입니다. 휴대폰의 인증 앱을 여세요.'}
          </p>
          {inlineError ? (
            <span className="error-msg" id="login-error" role="alert">
              <i className="ic ic-alert-circle" aria-hidden="true" />
              {inlineError}
            </span>
          ) : null}
          <form className="col" style={{ gap: 16 }} aria-label={codeMode === 'recovery' ? '2단계 복구 코드' : '2단계 인증 앱 코드'} aria-busy={busy || undefined} onSubmit={onSubmitCode}>
            <div className="field">
              {codeMode === 'recovery' ? (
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
                  <input
                    className="otp-input"
                    id="s2-otp"
                    name="code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    pattern="[0-9]*"
                    autoFocus
                    value={code}
                    readOnly={busy}
                    onChange={(e) => setCode(e.target.value)}
                    aria-invalid={failure?.kind === 'code' || inlineError ? 'true' : undefined}
                    aria-describedby={inlineError ? 's2-otp-h login-error' : 's2-otp-h'}
                  />
                  <span className="hint" id="s2-otp-h">
                    이 단계로 오면 첫 칸에 바로 입력할 수 있습니다
                  </span>
                </>
              )}
            </div>
            <button
              className="link-more"
              type="button"
              style={{ alignSelf: 'flex-start', background: 'transparent', border: 0, padding: 0, cursor: 'pointer' }}
              disabled={busy}
              onClick={() => {
                setCodeMode(codeMode === 'totp' ? 'recovery' : 'totp');
                setCode('');
                setFailure(null);
                setLocalError(null);
              }}
            >
              {codeMode === 'totp' ? '복구 코드로 로그인' : '인증 앱 코드로 로그인'}
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </button>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn btn-outline btn-lg" type="button" disabled={busy} onClick={backToStepOne}>
                이전
              </button>
              <button className="btn btn-primary btn-lg grow" type="submit" disabled={busy}>
                {busy ? <span className="spinner" aria-hidden="true" /> : null}
                로그인
              </button>
            </div>
            {busy ? (
              <span className="sr-only" role="status">
                {codeMode === 'recovery' ? '복구 코드를 확인하고 있습니다' : '인증 앱 코드를 확인하고 있습니다'}
              </span>
            ) : null}
            {failure && loginRetryable(failure) ? (
              <button className="btn btn-outline btn-lg btn-block" type="button" disabled={busy} onClick={() => void runCode()}>
                다시 시도
              </button>
            ) : null}
          </form>
        </div>
      )}

      {locked ? null : (
        <div className="col" style={{ gap: 16 }}>
          <hr className="divider" />
          <p className="t-sm muted">비밀번호를 잊었으면 PEAKET 운영자에게 재초대를 요청하세요</p>
        </div>
      )}
    </>
  );
}

/** 시간 잠금·보호 잠금(423 admin-account-locked). 보호 잠금은 원인을 알리지 않고 재초대만 안내한다 */
function LockedBlock({ failure, onReset }: { failure: Extract<LoginFailure, { kind: 'locked' }>; onReset: () => void }) {
  const protect = failure.lock === 'PROTECT';
  return (
    <div className="col" style={{ gap: 20 }}>
      <ResultBlock
        tone={protect ? 'danger' : 'warning'}
        icon={protect ? 'ic-lock' : 'ic-clock'}
        title={lockedTitleOf(failure)}
        body={lockedBodyOf(failure)}
      />
      <button className="btn btn-outline btn-lg btn-block" type="button" onClick={onReset}>
        로그인 화면으로 돌아가기
      </button>
    </div>
  );
}

/**
 * 사람 확인 자리(CMP-047). Turnstile 위젯은 아직 파트너 로그인에 붙이지 않았고(BOT-010·BOT-111의 남은 몫),
 * 지금은 디자인 자리만 둔다. 위젯이 붙기 전에는 humanCheckToken 없이 다시 보내면 428이 다시 온다.
 */
function HumanCheckSlot() {
  return (
    <div className="field">
      <span className="label" id="s1-hc-l">
        사람 확인
      </span>
      <div
        className="center t-sm muted"
        role="group"
        aria-labelledby="s1-hc-l"
        aria-describedby="s1-hc-h"
        style={{
          height: 72,
          padding: '0 16px',
          border: '1px dashed var(--border-input)',
          borderRadius: 'var(--r-md)',
          background: 'var(--surface-muted)',
          textAlign: 'center',
        }}
      >
        사람 확인 창이 이 자리에 열립니다
      </div>
      <span className="hint" id="s1-hc-h">
        로그인 실패가 반복되어 사람 확인을 마친 뒤 다시 시도합니다. 5회 연속 실패하면 계정이 잠깁니다
      </span>
    </div>
  );
}
