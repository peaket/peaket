// SCR-028 시간 잠금 해제(/unlock#token=, d5 §7.1 '잠금 해제 화면', openapi createOpsAuthUnlock). 셸 없이 가운데 카드.
// 토큰은 열자마자 주소에서 지우고 메모리에만 둔다. 풀어도 세션은 생기지 않아 로그인 화면으로 보낸다.
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router';
import { OTPInput } from '@peaket/ds/OTPField';
import { ensureConsoleApi } from '@/shared/api';
import { useDocumentTitle } from '@/shared/lib/title';
import { useLinkToken } from '../model/link-token';
import { unlockProblem } from '../model/unlock';
import { AuthCard, AuthState, FieldError } from './AuthCard';

type View = { kind: 'form' } | { kind: 'done' } | { kind: 'ended'; title: string; text: string };
const BAD_LINK: View = { kind: 'ended', title: '이 링크는 더 쓸 수 없습니다', text: '로그인 화면에서 [해제 링크 다시 받기]를 누르세요' };

export function UnlockPage() {
  const token = useLinkToken();
  const [view, setView] = useState<View>(token ? { kind: 'form' } : BAD_LINK);
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDocumentTitle('계정 잠금 풀기');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !token) return;
    if (code.trim() === '') {
      setError(recovery ? '복구 코드를 넣어 주세요' : '인증 앱의 6자리 코드를 넣어 주세요');
      return;
    }
    if (!ensureConsoleApi()) {
      setError('관제 API 주소가 설정되지 않았습니다');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { createOpsAuthUnlock } = await import('@peaket/api-client/endpoints/ops');
      await createOpsAuthUnlock({ unlockToken: token, code: code.trim() });
      setView({ kind: 'done' });
    } catch (err) {
      const p = unlockProblem(err);
      setCode('');
      if (p.kind === 'ended') setView(p);
      else if (p.kind !== 'done') setError(p.text);
    } finally {
      setBusy(false);
    }
  };

  const field = {
    id: 'ul-code',
    autoFocus: true,
    value: code,
    onChange: (e: ChangeEvent<HTMLInputElement>) => setCode(e.target.value),
    'aria-invalid': error ? ('true' as const) : undefined,
    'aria-describedby': error ? 'ul-e' : undefined,
  };

  if (view.kind === 'done') {
    return (
      <AuthCard titleId="ul-t">
        <AuthState id="ul-t" tone="success" icon="ic-check" title="잠금을 풀었습니다" text="다시 로그인해 주세요" />
        <Link className="btn btn-primary btn-lg btn-block" to="/login">
          로그인
        </Link>
      </AuthCard>
    );
  }
  if (view.kind === 'ended') {
    return (
      <AuthCard titleId="ul-t" alert>
        <AuthState id="ul-t" tone="danger" icon="ic-lock" title={view.title} text={view.text} />
        <Link className="btn btn-secondary btn-lg btn-block" to="/login">
          로그인 화면으로
        </Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard titleId="ul-t">
      <div className="col" style={{ gap: 6 }}>
        <h1 className="t-xl" id="ul-t">
          계정 잠금 풀기
        </h1>
        <p className="t-sm muted" id="ul-d">
          인증 앱의 6자리 코드나 복구 코드를 넣으면 잠금이 풀립니다. 그 뒤 비밀번호와 인증 앱 코드로 로그인합니다.
        </p>
      </div>
      <form className="col" style={{ gap: 16 }} aria-describedby="ul-d" onSubmit={submit}>
        <div className="field">
          <label className="label" htmlFor="ul-code">
            {recovery ? '복구 코드' : '인증 앱의 6자리 코드'}
          </label>
          {recovery ? <input key="recovery" className="input" type="text" inputMode="text" autoComplete="off" maxLength={32} {...field} /> : <OTPInput key="totp" {...field} />}
          <FieldError id="ul-e" text={error} />
        </div>
        <button
          className="btn btn-text"
          type="button"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => {
            setRecovery((v) => !v);
            setCode('');
            setError(null);
          }}
        >
          {recovery ? '인증 앱 코드로 풀기' : '복구 코드로 풀기'}
        </button>
        <button className="btn btn-primary btn-lg btn-block" type="submit" aria-disabled={busy ? 'true' : undefined}>
          {busy ? '푸는 중…' : '잠금 풀기'}
        </button>
      </form>
      <p className="t-xs muted">이 화면도 허용된 사내 네트워크와 VPN에서만 열립니다.</p>
    </AuthCard>
  );
}
