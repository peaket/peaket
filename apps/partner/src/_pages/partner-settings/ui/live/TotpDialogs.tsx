'use client';
// 내 계정의 인증 앱 다시 등록과 새 복구 코드 대화상자(F-07-13). QR·설정 키와 코드는 부른 쪽이 주고, 닫으면 부른 쪽이 지운다.
import { OTPInput } from '@peaket/ds/OTPField';
import { useState } from 'react';
import { TotpSetupValues, type TotpSetup } from '@/features/totp-setup';
import { confirmPartnerTotpEnrollment } from '@/shared/api/partner-live';
import { isProblem } from '@/shared/api/problem';
import { CopyButton } from '@/shared/ui/CopyButton';
import { Modal } from '@/shared/ui/Modal';
import { accountSecurityProblemMessage, recoveryCodeDialogState } from '../../model/account-live';

/** 재인증한 뒤 받은 QR을 보이고, 새로 등록한 앱의 코드로 확인한다. 확인하면 새 복구 코드가 온다 */
export function TotpDialog({ setup, onConfirmed, onClose }: { setup: TotpSetup; onConfirmed: (recoveryCodes: string[]) => void; onClose: () => void }) {
  const [totpCode, setTotpCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      <ol className="col t-sm" style={{ gap: 4, paddingLeft: 20, listStyle: 'decimal' }}>
        <li>휴대폰의 인증 앱(Google Authenticator 등)을 열고 계정 추가를 누릅니다.</li>
        <li>아래 QR을 찍습니다.</li>
        <li>앱에 새로 생긴 6자리 코드를 아래 칸에 넣습니다.</li>
      </ol>
      <TotpSetupValues setup={setup} />
      {error ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {error}
        </span>
      ) : null}
      <div className="field">
        <label className="label" htmlFor="as-totp-code">
          새로 등록한 인증 앱의 6자리 코드
        </label>
        <OTPInput id="as-totp-code" value={totpCode} aria-describedby="as-totp-code-h" onChange={(e) => setTotpCode(e.target.value)} />
        <span className="hint" id="as-totp-code-h">
          마치기 전에는 지금 쓰는 인증 앱이 그대로 유지됩니다. 마치면 전에 등록한 인증 앱과 전에 받은 복구 코드는 쓸 수 없습니다
        </span>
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
      <p className="t-sm">
        인증 앱을 쓸 수 없을 때 6자리 코드 대신 넣는 코드 {recoveryCodes.length}개입니다. 코드마다 한 번만 쓸 수 있고, 이 창을 닫으면 다시 볼 수 없습니다. 전에 받은 복구 코드는 이제 쓸 수 없습니다.
      </p>
      <ul className="code grid grid-cols-1 gap-x-4 gap-y-1.5 p-3.5 sm:grid-cols-2" aria-label="복구 코드" style={{ margin: 0, listStyle: 'none' }}>
        {recoveryCodes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <CopyButton text={recoveryCodes.join('\n')} label="복구 코드 모두 복사" />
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
