'use client';
// 재인증 뒤 새 정산 계좌를 적는 창. 차례와 값은 model/use-payout-change.ts가 들고 있다.
import { REFUND_BANKS } from '@peaket/validation/refund-account';
import { Modal } from '@/shared/ui/Modal';
import { ACCOUNT_NUMBER_MAX, HOLDER_NAME_MAX, type PayoutChange } from '../../model/use-payout-change';

/** isFirst는 등록한 계좌가 아직 없을 때다. 첫 계좌에는 지급 보류가 없다 */
export function PayoutChangeDialog({ change, isFirst }: { change: PayoutChange; isFirst: boolean }) {
  const { busy, error, bankCode, accountNumber, holderName } = change;
  return (
    <Modal id="po-live-change" defaultOpen persistent labelledBy="po-live-change-t" describedBy="po-live-change-d" maxWidth={480}>
      <h2 className="dialog-title" id="po-live-change-t">
        {isFirst ? '정산 계좌 등록' : '정산 계좌 바꾸기'}
      </h2>
      <div className="banner banner-success" role="status">
        <i className="ic ic-check-circle" aria-hidden="true" />
        <div className="banner-body">비밀번호와 인증 앱 코드로 다시 인증하고, 패스키로 한 번 더 확인했습니다. 이 인증은 5분 안에 한 번 쓸 수 있습니다.</div>
      </div>
      {error ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {error}
        </span>
      ) : null}
      <div className="field">
        <label className="label" htmlFor="po-live-bank">
          은행
        </label>
        <div className="input-group">
          <select id="po-live-bank" autoComplete="off" value={bankCode} onChange={(e) => change.setBankCode(e.target.value)}>
            <option value="">은행을 고르세요</option>
            {REFUND_BANKS.map((b) => (
              <option key={b.code} value={b.code}>
                {b.label}
              </option>
            ))}
          </select>
          <i className="ic ic-chevron-down" aria-hidden="true" />
        </div>
      </div>
      <div className="field">
        <label className="label" htmlFor="po-live-num">
          계좌번호
        </label>
        <input
          className="input"
          id="po-live-num"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="숫자만 입력합니다"
          value={accountNumber}
          onChange={(e) => change.setAccountNumber(e.target.value.replace(/[^0-9]/g, '').slice(0, ACCOUNT_NUMBER_MAX))}
        />
      </div>
      <div className="field">
        <label className="label" htmlFor="po-live-holder">
          예금주
        </label>
        <input
          className="input"
          id="po-live-holder"
          type="text"
          autoComplete="off"
          maxLength={HOLDER_NAME_MAX}
          value={holderName}
          onChange={(e) => change.setHolderName(e.target.value)}
          aria-describedby="po-live-holder-h"
        />
        <span className="hint" id="po-live-holder-h">
          예금주가 판매자 상호나 대표자와 같은 계좌만 받습니다
        </span>
      </div>
      <p className="t-sm" id="po-live-change-d">
        {isFirst ? null : '바꾸면 3영업일 동안 지급이 보류됩니다. '}
        계좌번호는 저장하지 않고 결제사 지급대행 등록에 바로 넘깁니다.
      </p>
      <div className="dialog-actions">
        <button className="btn btn-outline" type="button" disabled={busy} onClick={change.close}>
          {isFirst ? '등록하지 않고 닫기' : '바꾸지 않고 닫기'}
        </button>
        <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void change.submit()}>
          {busy ? <span className="spinner" aria-hidden="true" /> : null}
          {isFirst ? '계좌를 등록합니다' : '계좌를 바꾸고 3영업일 지급을 보류합니다'}
        </button>
      </div>
    </Modal>
  );
}
