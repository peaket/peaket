'use client';
// 정산 계좌를 바꾸기 전 재인증 창. 차례와 값은 model/use-payout-change.ts가 들고 있다.
import { OTPInput } from '@peaket/ds/OTPField';
import { Modal } from '@/shared/ui/Modal';
import type { PayoutChange } from '../../model/use-payout-change';

export function PayoutReauthDialog({ change }: { change: PayoutChange }) {
  const { busy, error } = change;
  return (
    <Modal id="po-live-reauth" defaultOpen persistent labelledBy="po-live-reauth-t" describedBy="po-live-reauth-d" maxWidth={440}>
      <h2 className="dialog-title" id="po-live-reauth-t">
        다시 인증합니다
      </h2>
      <nav className="stepper" aria-label="재인증 단계">
        <span className="step is-current" aria-current="step">
          <span className="step-num">1</span>비밀번호·인증 앱 코드
        </span>
        <span className="step-line" />
        <span className="step">
          <span className="step-num">2</span>패스키
        </span>
      </nav>
      <p className="t-sm" id="po-live-reauth-d">
        정산 계좌를 바꾸기 전에 비밀번호와 인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다.
      </p>
      {error ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {error}
        </span>
      ) : null}
      <div className="field">
        <label className="label" htmlFor="po-live-pw">
          비밀번호
        </label>
        <input className="input" id="po-live-pw" type="password" autoComplete="current-password" value={change.password} onChange={(e) => change.setPassword(e.target.value)} />
      </div>
      <div className="field">
        <label className="label" htmlFor="po-live-otp">
          인증 앱의 6자리 코드
        </label>
        <OTPInput id="po-live-otp" value={change.code} aria-describedby="po-live-otp-h" onChange={(e) => change.setCode(e.target.value)} />
        <span className="hint" id="po-live-otp-h">
          한 번 쓴 코드는 다시 받지 않습니다. 방금 로그인하거나 인증하는 데 썼다면 앱에 새 코드가 뜬 뒤에 넣어 주세요
        </span>
      </div>
      <p className="t-xs muted">다음을 누르면 브라우저의 패스키 창이 열립니다.</p>
      <div className="dialog-actions">
        <button className="btn btn-outline" type="button" onClick={change.close}>
          바꾸지 않고 닫기
        </button>
        <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void change.reauth()}>
          {busy ? <span className="spinner" aria-hidden="true" /> : <i className="ic ic-key" aria-hidden="true" />}
          다시 인증하고 패스키로 확인
        </button>
      </div>
    </Modal>
  );
}
