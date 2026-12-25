'use client';
// SCR-020 파트너 로그인의 실제 판(openapi POST /v1/partner/auth/sessions).
// 1단계(이메일·비밀번호)가 통과하면 서버가 준 loginStep으로 2단계(TOTP)를 부르고,
// 2단계가 DONE이면 gw-partner가 내린 세션 쿠키를 브라우저가 받은 뒤 파트너 홈(/events)으로 간다. 유휴 시계도 이때 다시 센다(ADR-0505 결정 4).
// 실패는 model/login-live.ts가 계약의 오류 이름만으로 기존 디자인 상태(실패·반복 실패·시간 잠금·보호 잠금)에 모은다.
// 사람 확인은 서버가 요구하고 이용자가 국외 이전에 동의한 뒤에만 창을 띄우고(ADR-0590), 받은 토큰은 다음 1단계 요청에 한 번만 싣는다(ADR-0519 결정 4, auth-controls §2.3).
// 목업 값을 쓰지 않는다: 이메일은 사용자가 넣고, 비밀번호·코드는 이 부품의 상태에만 둔다(성공하면 지운다).
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { endSessionInEveryTab } from '@peaket/api-client/query/session';
import { createPartnerLoginSession } from '@/shared/api/partner-live';
import { lockNeedsLink } from '@/shared/lib/account-lock';
import { browserDeviceId } from '@/shared/lib/device-id';
import { markSessionTouched } from '@/shared/lib/session-clock';
import { PasswordInput } from '@/shared/ui/PasswordInput';
import { resendUnlockLink } from '../api/unlock';
import { OWNER_CHECK_SENT_TEXT } from '../model/owner-check';
import {
  loginDestination,
  loginFailureText,
  loginCodeValid,
  loginRetryable,
  lockedBodyOf,
  lockedTitleOf,
  needsHumanCheck,
  remainingAttemptsText,
  submitCode,
  submitPassword,
  type LoginCodeMode,
  type LoginFailure,
  type LoginTransport,
} from '../model/login-live';
import { RESENT_TEXT, resendFailureText } from '../model/unlock-live';
import { LoginStepper, ResultBlock } from './AuthFrame';
import { HumanCheck, type HumanCheckTrouble } from './HumanCheck';

const transport: LoginTransport = { createSession: createPartnerLoginSession };

/** 로그인을 마쳤다. 앞 세션에서 받아 둔 값을 버리고(다른 탭도) 유휴 시계를 다시 센다 */
function startSession(): void {
  endSessionInEveryTab();
  markSessionTouched();
}

/** 지금 필요한 사람 확인 하나. round가 바뀌면 창을 새로 띄운다. token은 마친 뒤 보내기 전까지만 있다 */
interface HumanCheckRound {
  round: number;
  token: string | null;
  trouble: HumanCheckTrouble | null;
}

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
  /** 사람 확인이 필요 없으면 null이고, 창도 외부 스크립트도 싣지 않는다 */
  const [humanCheck, setHumanCheck] = useState<HumanCheckRound | null>(null);
  /** 사람 확인 도구의 국외 이전 동의. 화면을 새로 열면 다시 묻는다(ADR-0590) */
  const [hasAgreedHumanCheck, setHasAgreedHumanCheck] = useState(false);
  // 같은 틱에 두 번 눌러도 요청이 둘 나가지 않게 state와 별개로 잠근다
  const inFlight = useRef(false);

  const locked = failure?.kind === 'locked' ? failure : null;
  const credentialsBanner = failure?.kind === 'credentials' ? failure : null;
  const inlineError =
    localError ??
    (failure && failure.kind !== 'credentials' && failure.kind !== 'locked' && failure.kind !== 'human-check-down' ? loginFailureText(failure, codeMode) : null);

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
      const result = await submitPassword(transport, { email: emailValue, password: passwordValue, ...(deviceId === undefined ? {} : { deviceId }), ...(humanCheckToken === null ? {} : { humanCheckToken }) });
      if (result.kind !== 'failed') setHumanCheck(null);
      if (result.kind === 'totp') {
        setLoginStep(result.loginStep);
        setPassword('');
        setCode('');
        setStep(2);
        return;
      }
      if (result.kind === 'done') {
        startSession();
        router.replace(loginDestination(next));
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
        startSession();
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
        <LockedBlock failure={locked} email={email.trim()} onReset={backToStepOne} />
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
            {humanCheck ? (
              <HumanCheck
                key={humanCheck.round}
                agreed={hasAgreedHumanCheck}
                onAgree={() => setHasAgreedHumanCheck(true)}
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

/** 사람 확인에 동의하지 않은 사람에게 본인 확인 링크를 보낸다(ADR-0590 결정 3). 계정이 있는지는 알리지 않는다 */
async function requestOwnerCheckLink(email: string): Promise<string> {
  try {
    await resendUnlockLink(email.trim());
    return OWNER_CHECK_SENT_TEXT;
  } catch (e) {
    return resendFailureText(e, Date.now());
  }
}

type Resend = { kind: 'idle' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'failed'; text: string };

/** 로그인 실패 잠금·보호 잠금(423 admin-account-locked). 보호 잠금은 원인을 알리지 않고 재초대만 안내하며, 해제 링크를 다시 보내지 않는다 */
function LockedBlock({ failure, email, onReset }: { failure: Extract<LoginFailure, { kind: 'locked' }>; email: string; onReset: () => void }) {
  const protect = failure.lock === 'PROTECT';
  return (
    <div className="col" style={{ gap: 20 }}>
      <ResultBlock
        tone={protect ? 'danger' : 'warning'}
        icon={protect ? 'ic-lock' : 'ic-clock'}
        title={lockedTitleOf(failure)}
        body={lockedBodyOf(failure)}
      />
      {lockNeedsLink(failure) ? <ResendUnlockLink email={email} /> : null}
      <button className="btn btn-outline btn-lg btn-block" type="button" onClick={onReset}>
        로그인 화면으로 돌아가기
      </button>
    </div>
  );
}

/** [ 해제 링크 다시 받기 ](auth-controls §3.3, ADR-0519 결정 5) */
function ResendUnlockLink({ email }: { email: string }) {
  const [resend, setResend] = useState<Resend>({ kind: 'idle' });
  const sending = useRef(false);

  async function send() {
    if (sending.current) return;
    sending.current = true;
    setResend({ kind: 'sending' });
    try {
      await resendUnlockLink(email);
      setResend({ kind: 'sent' });
    } catch (e) {
      setResend({ kind: 'failed', text: resendFailureText(e, Date.now()) });
    } finally {
      sending.current = false;
    }
  }

  const isSending = resend.kind === 'sending';
  return (
    <>
      <button className="btn btn-primary btn-lg btn-block" type="button" disabled={isSending} aria-describedby={resend.kind === 'failed' ? 's5-e' : undefined} onClick={() => void send()}>
        {isSending ? <span className="spinner" aria-hidden="true" /> : <i className="ic ic-mail" aria-hidden="true" />}
        해제 링크 다시 받기
      </button>
      {resend.kind === 'sent' ? (
        <p className="t-sm" role="status">
          {RESENT_TEXT}
        </p>
      ) : null}
      {resend.kind === 'failed' ? (
        <span className="error-msg" id="s5-e" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {resend.text}
        </span>
      ) : null}
    </>
  );
}
