'use client';
// SCR-064 역할 변경·초대 직전 재인증 대화상자(CMP-064 admin, act PERMISSION_CHANGE).
// 공용 features/admin-reauth 대화상자는 APPROVAL·OPS_COMMAND·AUTHORITY_DATA만 받아 권한 변경 묶음을 요청하지 못한다.
// 비밀번호·TOTP를 받고, 서버가 요구하면 브라우저 패스키 확인까지 마친 뒤 토큰을 부모에게 한 번 넘긴다.
// 토큰·비밀번호·인증 코드는 저장하지 않고 창을 닫거나 성공하면 화면 상태에서도 지운다.
import { useState } from 'react';
import { reauthErrorMessage } from '@/features/admin-reauth/api';
import { PasskeyHelp } from '@/features/admin-reauth/PasskeyHelp';
import { Overlay } from '@/shared/ui/Overlay';
import { requestPermissionReauth } from '../model/permission-reauth';

export function ReauthDialog({
  open,
  target,
  onDone,
  onClose,
}: {
  open: boolean;
  /** 무엇을 바꾸는지(계정 이름·바꿀 역할) */
  target?: string;
  onDone: (token: string) => void;
  onClose: () => void;
}) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const close = () => {
    if (busy) return;
    setPassword('');
    setCode('');
    setError(null);
    onClose();
  };

  const submit = async () => {
    if (!password || !code.trim()) {
      setError('비밀번호와 인증 앱의 6자리 코드를 넣어 주세요');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const token = await requestPermissionReauth({ password, code: code.trim() });
      setPassword('');
      setCode('');
      onDone(token);
    } catch (e) {
      setError(reauthErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Overlay onClose={close}>
      <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="acc-reauth-h" aria-describedby="acc-reauth-d" style={{ maxWidth: 460 }}>
        <div className="row between" style={{ gap: 8 }}>
          <h2 className="dialog-title" id="acc-reauth-h">
            권한을 바꾸기 전에 다시 인증합니다
          </h2>
          <span className="badge badge-primary">
            <i className="ic ic-shield" aria-hidden="true" />
            admin
          </span>
        </div>
        <p className="t-sm" id="acc-reauth-d">
          {target ? `${target} 작업을 기록하기 전에 ` : ''}비밀번호와 인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다. 재인증은 5분 동안 이 작업에 한 번 쓸 수 있습니다.
        </p>
        <label className="field">
          <span className="label">비밀번호</span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            maxLength={1024}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
          />
        </label>
        <label className="field">
          <span className="label">인증 앱의 6자리 코드</span>
          <input
            className="input"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            maxLength={7}
            placeholder="123456"
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        {error ? (
          <p className="t-sm" role="alert" style={{ color: 'var(--danger)' }}>
            {error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={close} disabled={busy}>
            취소
          </button>
          <button className="btn btn-primary" type="button" onClick={() => void submit()} disabled={busy}>
            {busy ? '확인 중…' : '확인하고 계속'}
          </button>
        </div>
        <PasskeyHelp>패스키를 등록하지 않은 계정은 권한을 바꾸지 못합니다.</PasskeyHelp>
      </section>
    </Overlay>
  );
}
