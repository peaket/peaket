'use client';
// 내 계정의 인증 앱 다시 등록과 새 복구 코드 대화상자(F-07-13). 비밀 키와 코드는 부른 쪽이 주고, 닫으면 부른 쪽이 지운다.
import { useState } from 'react';
import { confirmPartnerTotpEnrollment } from '@/shared/api/partner-live';
import { isProblem } from '@/shared/api/problem';
import { Modal } from '@/shared/ui/Modal';
import { accountSecurityProblemMessage, recoveryCodeDialogState, totpSecretOf, totpSecretText } from '../../model/account-live';

/** 재인증한 뒤 받은 비밀 키를 보이고, 앱의 코드로 확인한다. 확인하면 새 복구 코드가 온다 */
export function TotpDialog({ otpauthUri, onConfirmed, onClose }: { otpauthUri: string; onConfirmed: (recoveryCodes: string[]) => void; onClose: () => void }) {
  const [totpCode, setTotpCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // QR 라이브러리를 더하지 않는다. otpauth 주소와 비밀 키를 글로 보여 사용자가 인증 앱에 직접 넣는다(계획 §감독 4)
  const totpSecret = totpSecretOf(otpauthUri);

  async function confirm() {
    const typed = totpCode.replace(/\s/g, '');
    if (!/^\d{6}$/.test(typed)) {
      setError('인증 앱의 6자리 코드를 적어 주세요');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { recoveryCodes } = await confirmPartnerTotpEnrollment(typed);
      onConfirmed(recoveryCodes);
    } catch (e) {
      setTotpCode('');
      setError(isProblem(e) ? accountSecurityProblemMessage(e) : '인증 앱 코드를 확인하지 못했습니다');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal id="account-security-totp" defaultOpen persistent labelledBy="as-totp-t" maxWidth={480}>
      <h2 className="dialog-title" id="as-totp-t">
        인증 앱 다시 등록
      </h2>
      <p className="t-sm">인증 앱에 아래 주소를 넣거나 비밀 키를 직접 입력한 뒤, 앱에 표시되는 6자리 코드를 넣어 주세요.</p>
      <p className="t-xs muted">QR 코드 대신 otpauth 주소와 비밀 키를 글로 보입니다.</p>
      <code className="t-xs" style={{ wordBreak: 'break-all', background: 'var(--surface-muted)', padding: 8, borderRadius: 'var(--r-md)' }}>
        {otpauthUri}
      </code>
      {totpSecret ? (
        <div className="field">
          <span className="label" id="as-totp-secret-l">
            비밀 키
          </span>
          <code
            className="t-sm"
            id="as-totp-secret"
            aria-labelledby="as-totp-secret-l"
            data-testid="totp-secret"
            style={{ wordBreak: 'break-all', background: 'var(--surface-muted)', padding: 8, borderRadius: 'var(--r-md)' }}
          >
            {totpSecretText(totpSecret)}
          </code>
        </div>
      ) : null}
      {error ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {error}
        </span>
      ) : null}
      <div className="field">
        <label className="label" htmlFor="as-totp-code">
          인증 앱의 6자리 코드
        </label>
        <input className="otp-input" id="as-totp-code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={totpCode} onChange={(e) => setTotpCode(e.target.value)} />
      </div>
      <div className="dialog-actions">
        <button className="btn btn-outline" type="button" onClick={onClose}>
          닫기
        </button>
        <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void confirm()}>
          {busy ? <span className="spinner" aria-hidden="true" /> : null}
          인증 앱 등록을 마칩니다
        </button>
      </div>
    </Modal>
  );
}

/** 새 복구 코드. 한 번만 보이고 "저장했습니다" 전에는 닫지 않는다 */
export function RecoveryCodesDialog({ recoveryCodes, onClose }: { recoveryCodes: readonly string[]; onClose: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <Modal id="account-security-codes" defaultOpen persistent labelledBy="as-codes-t" maxWidth={480}>
      <h2 className="dialog-title" id="as-codes-t">
        복구 코드
      </h2>
      <p className="t-sm">아래 코드는 이 화면에서 한 번만 보입니다. 안전한 곳에 저장해 주세요.</p>
      <div className="col" style={{ gap: 4 }}>
        {recoveryCodes.map((c) => (
          <code key={c} className="t-sm">
            {c}
          </code>
        ))}
      </div>
      <label className="row t-sm" style={{ gap: 8 }}>
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        저장했습니다
      </label>
      <div className="dialog-actions">
        <button className="btn btn-primary" type="button" disabled={!recoveryCodeDialogState(saved).closeEnabled} onClick={onClose}>
          닫기
        </button>
      </div>
    </Modal>
  );
}
