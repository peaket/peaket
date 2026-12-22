'use client';
// SCR-020 ④ 초대 수락의 네 단계 화면(d5 §6.1 ④, 보드 SCR-020). 서버 호출과 차례는 InviteLive가 맡고, 여기는 입력과 모양만 둔다.
// 단계가 넘어가면 부품이 사라지므로 비밀번호·코드 입력값도 함께 사라진다.
import { useState, type FormEvent, type ReactNode, type Ref } from 'react';
import { QrPattern } from '@peaket/ds/RotatingQR';
import { totpSecretText } from '@/shared/lib/otpauth';
import { PASSWORD_HINT, PASSWORD_REJECT_HINT } from '@/shared/lib/password-rules';
import { PasswordInput } from '@/shared/ui/PasswordInput';
import { passwordIssue, setupCodeOf, type TotpSetup } from '../model/invite-live';
import { TextButton } from './AuthFrame';

interface StepProps {
  /** 단계가 바뀌면 초점을 옮길 제목 */
  headingRef: Ref<HTMLHeadingElement>;
  busy: boolean;
  /** 서버가 준 실패 글(이미 우리 문구로 바꾼 것) */
  error: string | null;
}

export function StepError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span className="error-msg" id={id} role="alert">
      <i className="ic ic-alert-circle" aria-hidden="true" />
      {children}
    </span>
  );
}

function StepHeading({ id, headingRef, children }: { id: string; headingRef: Ref<HTMLHeadingElement>; children: ReactNode }) {
  return (
    <h2 className="t-lg" id={id} ref={headingRef} tabIndex={-1} style={{ outline: 'none' }}>
      {children}
    </h2>
  );
}

function SubmitButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={busy}>
      {busy ? <span className="spinner" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

/** 값을 클립보드에만 복사한다. 권한이 없거나 막히면 직접 고르게 안내한다 */
function CopyButton({ text, label, describedBy }: { text: string; label: string; describedBy?: string }) {
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setResult('copied');
    } catch {
      setResult('failed');
    }
  }
  return (
    <div className="col">
      <button className="btn btn-outline btn-block" type="button" aria-describedby={describedBy} onClick={() => void copy()}>
        <i className="ic ic-copy" aria-hidden="true" />
        {label}
      </button>
      {/* 화면 낭독기가 바뀐 글을 읽도록 빈 채로 먼저 둔다 */}
      <span className="hint" role="status" style={result ? { marginTop: 6 } : undefined}>
        {result === 'copied' ? '복사했습니다' : result === 'failed' ? '복사하지 못했습니다. 글자를 직접 골라 복사해 주세요' : null}
      </span>
    </div>
  );
}

export function PasswordStep({ headingRef, busy, error, rejected, onSubmit }: StepProps & { rejected: boolean; onSubmit: (password: string) => void }) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [issue, setIssue] = useState<string | null>(null);
  const message = issue ?? error;

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // 비밀번호 관리자의 자동 입력이 React 상태를 거치지 않아도 값이 빠지지 않게 폼에서 읽는다(로그인 화면과 같은 방식)
    const fd = new FormData(e.currentTarget);
    const next = String(fd.get('new-password') ?? '');
    const nextAgain = String(fd.get('new-password-again') ?? '');
    setPassword(next);
    setAgain(nextAgain);
    const found = passwordIssue(next, nextAgain);
    setIssue(found);
    if (!found) onSubmit(next);
  }

  return (
    <form className="col" style={{ gap: 16 }} aria-labelledby="iv-pw-t" aria-busy={busy || undefined} onSubmit={submit}>
      <StepHeading id="iv-pw-t" headingRef={headingRef}>
        비밀번호 만들기
      </StepHeading>
      <div className="field">
        <label className="label" htmlFor="iv-pw">
          새 비밀번호
        </label>
        <PasswordInput
          id="iv-pw"
          name="new-password"
          autoComplete="new-password"
          toggleLabel="새 비밀번호 보기"
          value={password}
          onChange={setPassword}
          disabled={busy}
          invalid={message !== null}
          describedBy={message ? 'iv-pw-e iv-pw-h' : 'iv-pw-h'}
        />
        {message ? <StepError id="iv-pw-e">{message}</StepError> : null}
        <span className="hint" id="iv-pw-h">
          {rejected && !issue ? PASSWORD_REJECT_HINT : PASSWORD_HINT}
        </span>
      </div>
      <div className="field">
        <label className="label" htmlFor="iv-pw2">
          새 비밀번호 다시 입력
        </label>
        <PasswordInput id="iv-pw2" name="new-password-again" autoComplete="new-password" toggleLabel="다시 입력한 비밀번호 보기" value={again} onChange={setAgain} disabled={busy} />
      </div>
      <SubmitButton busy={busy}>비밀번호 만들기</SubmitButton>
      <p className="t-xs muted">다음 단계에서 인증 앱을 등록합니다.</p>
    </form>
  );
}

export function TotpStep({
  headingRef,
  busy,
  error,
  setup,
  onReload,
  onSubmit,
}: StepProps & { setup: TotpSetup | null; onReload: () => void; onSubmit: (code: string) => void }) {
  const [code, setCode] = useState('');
  const [issue, setIssue] = useState<string | null>(null);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const valid = setupCodeOf(String(new FormData(e.currentTarget).get('code') ?? ''));
    setIssue(valid ? null : '인증 앱에 보이는 숫자 6자리를 넣어 주세요');
    setCode('');
    if (valid) onSubmit(valid);
  }

  const message = issue ?? error;
  return (
    <>
      <section className="col" style={{ gap: 16 }} aria-labelledby="iv-totp-t">
        <div className="col" style={{ gap: 6 }}>
          <StepHeading id="iv-totp-t" headingRef={headingRef}>
            인증 앱 등록
          </StepHeading>
          <p className="t-sm muted max-md:hidden">휴대폰의 인증 앱으로 QR을 찍습니다. 인증 앱이 이 기기에 있으면 설정 키를 복사해 붙여 넣습니다.</p>
          <p className="t-sm muted md:hidden">다른 기기의 인증 앱으로 아래 QR을 찍거나, 이 휴대폰의 인증 앱에 설정 키를 붙여 넣습니다.</p>
        </div>
        {setup ? <SetupValues setup={setup} /> : null}
        {!setup && busy ? (
          <p className="t-sm muted" role="status">
            설정 키를 만들고 있습니다
          </p>
        ) : null}
        {!setup && !busy ? (
          <>
            {error ? <StepError id="iv-setup-e">{error}</StepError> : null}
            <button className="btn btn-outline btn-lg btn-block" type="button" onClick={onReload}>
              설정 키 다시 받기
            </button>
          </>
        ) : null}
        <div className="banner banner-info">
          <i className="ic ic-info" aria-hidden="true" />
          <div className="banner-body">휴대폰으로 로그인해 승인할 예정이라면, 휴대폰을 잃을 때 인증 앱까지 함께 잃지 않도록 인증 앱은 다른 기기에 등록하기를 권합니다.</div>
        </div>
      </section>

      {setup ? (
        <form className="col" style={{ gap: 16 }} aria-label="인증 앱 등록 확인" aria-busy={busy || undefined} onSubmit={submit}>
          <div className="field">
            <label className="label" htmlFor="iv-otp">
              인증 앱의 6자리 코드
            </label>
            <input
              className="otp-input"
              id="iv-otp"
              name="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              value={code}
              readOnly={busy}
              onChange={(e) => setCode(e.target.value)}
              aria-invalid={message ? 'true' : undefined}
              aria-describedby={message ? 'iv-otp-e iv-otp-h' : 'iv-otp-h'}
            />
            {message ? <StepError id="iv-otp-e">{message}</StepError> : null}
            <span className="hint" id="iv-otp-h">
              등록한 인증 앱에 보이는 코드로 확인합니다
            </span>
          </div>
          <SubmitButton busy={busy}>인증 앱 등록하기</SubmitButton>
          <p className="t-xs muted">다음 단계에서 패스키를 등록합니다.</p>
        </form>
      ) : null}
    </>
  );
}

/** QR과 설정 키. 둘은 같은 내용이라 QR을 그리지 못해도 등록할 수 있다 */
function SetupValues({ setup }: { setup: TotpSetup }) {
  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-start md:gap-5">
      {/* 등록 주소를 담은 QR은 한 변이 49칸 안팎이라, 휴대폰이 읽기 쉽게 보드의 견본(29칸, 164px)보다 크게 그린다 */}
      {setup.qr ? (
        <div className="w-[196px] flex-none self-center md:self-start">
          <QrPattern matrix={setup.qr} label="인증 앱 등록 QR. 설정 키와 같은 내용입니다" />
        </div>
      ) : null}
      <div className="col grow" style={{ gap: 8 }}>
        <p className="label" id="iv-key-l">
          설정 키
        </p>
        <p className="code px-3.5 py-2.5 text-center text-[15px] leading-[22px] md:px-3 md:text-left md:text-[14px] md:leading-[20px]" aria-labelledby="iv-key-l">
          {totpSecretText(setup.setupKey)}
        </p>
        <CopyButton text={setup.setupKey} label="설정 키 복사" describedBy="iv-key-h" />
        <span className="hint" id="iv-key-h">
          인증 앱에서 설정 키로 계정을 추가하는 메뉴를 고른 뒤 붙여 넣습니다
        </span>
      </div>
    </div>
  );
}

export function PasskeyStep({ headingRef, busy, error, required, onRegister, onSkip }: StepProps & { required: boolean; onRegister: () => void; onSkip: () => void }) {
  return (
    <section className="col" style={{ gap: 16 }} aria-labelledby="iv-key-t" aria-busy={busy || undefined}>
      <div className="col" style={{ gap: 6 }}>
        <StepHeading id="iv-key-t" headingRef={headingRef}>
          패스키 등록
        </StepHeading>
        <p className="t-sm muted" id="iv-pk-d">
          정산 계좌 변경·명단 내려받기·역할 변경을 할 때 한 번 더 확인하는 데 씁니다
        </p>
      </div>
      <div className="banner banner-info">
        <i className="ic ic-key" aria-hidden="true" />
        <div className="banner-body">
          {required ? '파트너 관리자는 이 단계를 마쳐야 계정이 활성화됩니다.' : '지금 등록하지 않아도 계정을 활성화할 수 있습니다.'} 패스키는 인증 앱을 대신하지 않습니다.
        </div>
      </div>
      {error ? <StepError id="iv-pk-e">{error}</StepError> : null}
      <button className="btn btn-primary btn-lg btn-block" type="button" aria-describedby={error ? 'iv-pk-e iv-pk-d' : 'iv-pk-d'} disabled={busy} onClick={onRegister}>
        {busy ? <span className="spinner" aria-hidden="true" /> : <i className="ic ic-key" aria-hidden="true" />}
        패스키 등록
      </button>
      {busy ? (
        <p className="t-sm muted" role="status">
          브라우저의 패스키 창에서 확인해 주세요
        </p>
      ) : null}
      {required ? null : (
        <TextButton onClick={onSkip} disabled={busy}>
          나중에 등록
        </TextButton>
      )}
      <p className="t-xs muted">다음 단계에서 복구 코드를 보관합니다.</p>
    </section>
  );
}

export function RecoveryCodesStep({ headingRef, busy, error, codes, onComplete }: StepProps & { codes: readonly string[]; onComplete: () => void }) {
  const [saved, setSaved] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);
  const message = issue ?? error;

  function complete() {
    setIssue(saved ? null : '복구 코드를 보관한 뒤 확인 칸을 체크해 주세요');
    if (saved) onComplete();
  }

  return (
    <section className="col" style={{ gap: 16 }} aria-labelledby="iv-codes-t" aria-busy={busy || undefined}>
      <div className="col" style={{ gap: 6 }}>
        <StepHeading id="iv-codes-t" headingRef={headingRef}>
          복구 코드 보관
        </StepHeading>
        <p className="t-sm muted">인증 앱을 쓸 수 없을 때 로그인하는 코드 {codes.length}개입니다. 코드마다 한 번만 쓸 수 있고, 이 화면을 떠나면 다시 볼 수 없습니다.</p>
      </div>
      <ul className="code grid grid-cols-1 gap-x-4 gap-y-1.5 p-3.5 sm:grid-cols-2" aria-label="복구 코드" style={{ margin: 0, listStyle: 'none' }}>
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <CopyButton text={codes.join('\n')} label="복구 코드 모두 복사" />
      <label className="check-row">
        <input
          className="cb"
          type="checkbox"
          checked={saved}
          disabled={busy}
          aria-describedby={message ? 'iv-codes-e' : undefined}
          onChange={(e) => {
            setSaved(e.target.checked);
            setIssue(null);
          }}
        />
        복구 코드를 안전한 곳에 보관했습니다
      </label>
      {message ? <StepError id="iv-codes-e">{message}</StepError> : null}
      <button className="btn btn-primary btn-lg btn-block" type="button" disabled={busy} onClick={complete}>
        {busy ? <span className="spinner" aria-hidden="true" /> : null}
        계정 활성화하기
      </button>
    </section>
  );
}
