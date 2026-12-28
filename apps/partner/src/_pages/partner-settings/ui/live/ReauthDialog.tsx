'use client';
// 내 계정의 보안 설정을 바꾸기 전 재인증(CMP-064 admin, 작업 묶음 ACCOUNT_SECURITY, d5 §6.1 '보안 설정 재인증').
// 비밀번호와 코드는 이 부품에만 두고, 재인증 토큰은 두지 않고 할 일(run)에 바로 넘긴다. 서버가 토큰을 한 번만 받으므로 실패하면 처음부터 다시 한다.
import { OTPInput } from '@peaket/ds/OTPField';
import { useEffect, useRef, useState } from 'react';
import { isProblem } from '@/shared/api/problem';
import { Modal } from '@/shared/ui/Modal';
import { accountSecurityProblemMessage, reauthFailureText, reauthWithPasskey } from '../../model/account-live';

export interface ReauthDialogProps {
  /** '보안 설정을 바꾸기 전에'처럼 무엇을 위한 재인증인지 */
  before: string;
  /** 등록한 패스키 수. 하나라도 있으면 패스키까지 확인한다 */
  passkeyCount: number;
  /** 재인증 뒤 할 일. 던지면 이 창에 까닭을 보이고 다시 받는다 */
  run: (reauthToken: string) => Promise<void> | void;
  /** run이 던진 것의 글 */
  failureText?: (e: unknown) => string;
  /** 앞선 시도가 실패해 다시 열렸을 때의 까닭 */
  initialError?: string | null;
  onClose: () => void;
}

const problemText = (e: unknown): string => (isProblem(e) ? accountSecurityProblemMessage(e) : reauthFailureText(e));

export function ReauthDialog({ before, passkeyCount, run, failureText = problemText, initialError = null, onClose }: ReauthDialogProps) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'typing' | 'confirming' | 'running'>('typing');
  const [error, setError] = useState(initialError);
  // 같은 틱에 두 번 눌러도 재인증이 둘 나가지 않게 state와 별개로 잠근다
  const sending = useRef(false);
  const isClosed = useRef(false);
  useEffect(() => {
    isClosed.current = false;
    return () => {
      isClosed.current = true;
    };
  }, []);

  /** 한 단계. 실패하면 글을 보이고 false */
  async function attempt(work: () => Promise<void> | void, textOf: (e: unknown) => string): Promise<boolean> {
    try {
      await work();
      return true;
    } catch (e) {
      setError(textOf(e));
      return false;
    }
  }

  async function confirm() {
    if (sending.current) return;
    const typedCode = code.replace(/\s/g, '');
    if (!password || !/^\d{6}$/.test(typedCode)) {
      setError('비밀번호와 인증 앱의 6자리 코드를 적어 주세요');
      return;
    }
    sending.current = true;
    setStep('confirming');
    setError(null);
    let reauthToken: string | null = null;
    const isReauthenticated = await attempt(async () => {
      const { requestAccountSecurityReauth } = await import('@/shared/api/reauth');
      reauthToken = await requestAccountSecurityReauth({ password, code: typedCode, withPasskey: reauthWithPasskey(passkeyCount) });
    }, problemText);
    setPassword('');
    setCode('');
    // 답을 기다리는 사이 닫았으면 할 일을 하지 않는다
    if (isReauthenticated && reauthToken !== null && !isClosed.current) {
      setStep('running');
      await attempt(() => run(reauthToken!), failureText);
    }
    sending.current = false;
    setStep('typing');
  }

  const busy = step !== 'typing';

  return (
    <Modal id="account-security-reauth" defaultOpen persistent labelledBy="as-reauth-t" maxWidth={440}>
      <h2 className="dialog-title" id="as-reauth-t">
        다시 인증합니다
      </h2>
      <p className="t-sm">{before} 비밀번호와 인증 앱 코드로 다시 인증합니다. 등록한 패스키가 있으면 패스키로 한 번 더 확인합니다.</p>
      {error ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {error}
        </span>
      ) : null}
      <div className="field">
        <label className="label" htmlFor="as-pw">
          비밀번호
        </label>
        <input className="input" id="as-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      <div className="field">
        <label className="label" htmlFor="as-otp">
          인증 앱의 6자리 코드
        </label>
        <OTPInput id="as-otp" value={code} aria-describedby="as-otp-h" onChange={(e) => setCode(e.target.value)} />
        <span className="hint" id="as-otp-h">
          한 번 쓴 코드는 다시 받지 않습니다. 방금 로그인하거나 인증하는 데 썼다면 앱에 새 코드가 뜬 뒤에 넣어 주세요
        </span>
      </div>
      <div className="dialog-actions">
        {/* 서버에서 바꾸는 중에 닫으면 결과(새 복구 코드 등)를 잃는다 */}
        <button className="btn btn-outline" type="button" disabled={step === 'running'} onClick={onClose}>
          닫기
        </button>
        <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void confirm()}>
          {busy ? <span className="spinner" aria-hidden="true" /> : null}
          다시 인증
        </button>
      </div>
    </Modal>
  );
}
