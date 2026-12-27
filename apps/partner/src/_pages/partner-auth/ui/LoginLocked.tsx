'use client';
// 로그인 잠금(423 admin-account-locked, d5 §6.1 '잠김'). 1단계와 2단계 어디서 잠겨도 같은 화면이다.
import { useRef, useState } from 'react';
import { lockNeedsLink } from '@/shared/lib/account-lock';
import { resendUnlockLink } from '../api/unlock';
import { lockedBodyOf, lockedTitleOf, type LoginFailure } from '../model/login-live';
import { RESENT_TEXT, resendFailureText } from '../model/unlock-live';
import { ResultBlock } from './AuthFrame';

export interface LoginLockedProps {
  failure: Extract<LoginFailure, { kind: 'locked' }>;
  /** 로그인에 넣었던 이메일(앞뒤 빈칸 없이). 해제 링크를 이리로 다시 보낸다 */
  email: string;
  onReset: () => void;
}

/** 로그인 실패 잠금·보호 잠금. 보호 잠금은 원인을 알리지 않고 재초대만 안내하며, 해제 링크를 다시 보내지 않는다 */
export function LoginLocked({ failure, email, onReset }: LoginLockedProps) {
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

type Resend = { kind: 'idle' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'failed'; text: string };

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
