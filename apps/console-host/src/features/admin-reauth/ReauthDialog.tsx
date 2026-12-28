'use client';
// 관제 admin 재인증(CMP-064 admin 모양). SCR-047·정산 확정 승인(act APPROVAL, d5 §7.8 ④, authz-matrix §6)과
// SCR-030 운영 명령 접수·승인·다시 시도·되돌리기(act OPS_COMMAND, control-tower §3, F-03-4), SCR-064 권한 변경(act PERMISSION_CHANGE)이 함께 쓴다. 글은 부르는 쪽이 넘긴다.
// 비밀번호·TOTP를 확인하고, 서버가 요구하면 브라우저 패스키 창까지 마친 뒤 토큰을 부모에게 한 번 넘긴다.
// 토큰·비밀번호·인증 코드는 저장하지 않고, 창을 닫거나 성공하면 화면 상태에서도 지운다.
import { useState, type FormEvent } from 'react';
import { Button } from '@peaket/ds/Button';
import { useLayout } from '@/shared/lib/layout';
import { Overlay } from '@/shared/ui/Overlay';
import { requestAccountSecurityReauth, requestApprovalReauth, requestReauth, reauthErrorMessage, type ReauthAct } from './api';
import { PasskeyHelp } from './PasskeyHelp';

/** 회차 취소 확정 화면(SCR-047)의 기본 글. 다른 화면은 description을 넘긴다 */
const APPROVAL_DESCRIPTION = '회차 취소 확정은 되돌릴 수 없습니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 패스키 창에서 확인해 주세요.';

/** 휴대폰 재인증 시트에만(d5 §3.9 '인증 앱 안내'). 서버는 인증 앱이 어느 기기에 있는지 몰라 권고만 한다 */
const PHONE_HINT = '휴대폰을 잃을 때 로그인과 인증 앱 코드를 함께 잃지 않도록, 인증 앱은 이 휴대폰이 아닌 다른 기기에 두기를 권합니다.';

export interface ReauthDialogProps {
  open: boolean;
  /** 재인증 동작. 기본 APPROVAL(회차 취소·정산) */
  act?: ReauthAct;
  /** 제목. 기본 '다시 인증해 주세요' */
  title?: string;
  /** 무엇을 위해 다시 인증하는지(부르는 쪽 글) */
  description?: string;
  /** 등록한 패스키가 있는가. act ACCOUNT_SECURITY만 본다: 하나도 없으면 비밀번호와 코드로 끝난다 */
  hasPasskey?: boolean;
  onDone: (token: string) => void;
  /** 재인증이 실패할 때마다(글은 이 창이 보인다) */
  onFailed?: (e: unknown) => void;
  onClose: () => void;
}

export function ReauthDialog({ open, act = 'APPROVAL', title = '다시 인증해 주세요', description = APPROVAL_DESCRIPTION, hasPasskey = true, onDone, onFailed, onClose }: ReauthDialogProps) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isPhone = useLayout() === 'phone';

  if (!open) return null;

  const close = () => {
    if (busy) return;
    setPassword('');
    setCode('');
    setError(null);
    onClose();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // 이 창을 품은 화면의 폼까지 보내지 않는다
    e.stopPropagation();
    if (busy) return;
    if (!password || !code.trim()) {
      setError('비밀번호와 인증 앱의 6자리 코드를 넣어 주세요');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const token = act === 'APPROVAL' ? await requestApprovalReauth({ password, code: code.trim() }) : act === 'ACCOUNT_SECURITY' ? await requestAccountSecurityReauth({ password, code: code.trim(), hasPasskey }) : await requestReauth({ act, password, code: code.trim() });
      setPassword('');
      setCode('');
      onDone(token);
    } catch (e) {
      setError(reauthErrorMessage(e));
      onFailed?.(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Overlay onClose={close}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="reauth-h" aria-describedby="reauth-d" aria-busy={busy || undefined} style={{ maxWidth: 460 }} onSubmit={(e) => void submit(e)}>
        <div className="row between" style={{ gap: 8 }}>
          <h2 className="dialog-title" id="reauth-h">
            {title}
          </h2>
          <span className="badge badge-primary">
            <i className="ic ic-shield" aria-hidden="true" />
            admin
          </span>
        </div>
        <p className="t-sm" id="reauth-d">
          {description}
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
            aria-describedby={isPhone ? 'reauth-phone' : undefined}
            onChange={(e) => setCode(e.target.value)}
          />
          {isPhone ? (
            <span className="hint" id="reauth-phone">
              {PHONE_HINT}
            </span>
          ) : null}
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
          <Button type="submit" loading={busy}>
            확인하고 계속
          </Button>
        </div>
        {act === 'ACCOUNT_SECURITY' ? null : <PasskeyHelp>패스키를 등록하지 않은 계정은 이 작업을 할 수 없습니다.</PasskeyHelp>}
      </form>
    </Overlay>
  );
}
