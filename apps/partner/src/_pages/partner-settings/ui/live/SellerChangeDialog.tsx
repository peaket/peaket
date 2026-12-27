'use client';
// 판매자 정보 변경 요청 창(d5 §6.1 ⑧). 입력과 호출은 model/use-seller-change.ts가 들고 있다.
// 태블릿·데스크톱에서만 연다(d5 §3.9: 판매자 정보 변경 요청은 휴대폰 범위 밖, 안내 카드는 SellerLiveView).
import type { SellerProfileField, SellerProfileInfo } from '@/shared/api/partner-live';
import { Modal } from '@/shared/ui/Modal';
import { SELLER_EVIDENCE_MAX, SELLER_PROFILE_FIELDS, sellerProfileRows } from '../../model/seller-live';
import type { SellerChange } from '../../model/use-seller-change';

/** 글 칸이 아닌 항목 */
const INPUT_TYPE: Partial<Record<SellerProfileField, 'email' | 'tel'>> = { email: 'email', phone: 'tel' };

export interface SellerChangeDialogProps {
  change: SellerChange;
  /** 지금 판매자 정보. 새 값 칸에 흐리게 보인다 */
  seller: SellerProfileInfo;
}

export function SellerChangeDialog({ change, seller }: SellerChangeDialogProps) {
  const { busy, checked, values, evidenceRef, formError } = change;
  const picked = SELLER_PROFILE_FIELDS.filter((f) => checked.includes(f.field));
  const currentRows = sellerProfileRows(seller);
  return (
    <div className="max-md:hidden">
      <Modal id="seller-req-live" defaultOpen persistent labelledBy="sr-live-t" describedBy="sr-live-w" maxWidth={520} sheetOnMobile={false}>
        <h2 className="dialog-title" id="sr-live-t">
          판매자 정보 변경 요청
        </h2>
        {formError ? (
          <div className="banner banner-danger" role="alert">
            <i className="ic ic-alert-circle" aria-hidden="true" />
            <div className="banner-body">{formError}</div>
          </div>
        ) : null}
        <fieldset className="col" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="label" style={{ marginBottom: 10 }}>
            바꿀 항목 (필수)
          </legend>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: '10px 16px' }}>
            {SELLER_PROFILE_FIELDS.map((f, i) => (
              <label key={f.field} className="check-row" htmlFor={`sr-live-c${i + 1}`}>
                <input
                  className="cb"
                  id={`sr-live-c${i + 1}`}
                  type="checkbox"
                  checked={checked.includes(f.field)}
                  disabled={busy}
                  onChange={() => change.toggle(f.field)}
                />
                {f.label}
              </label>
            ))}
          </div>
        </fieldset>
        {picked.length > 0 ? (
          <div className="col" style={{ gap: 12 }}>
            {picked.map((f) => (
              <div className="field" key={f.field}>
                <label className="label" htmlFor={`sr-live-v-${f.field}`}>
                  {f.label} 새 값 (필수)
                </label>
                <input
                  className="input"
                  id={`sr-live-v-${f.field}`}
                  type={INPUT_TYPE[f.field] ?? 'text'}
                  autoComplete="off"
                  placeholder={currentRows.find((row) => row.field === f.field)?.value ?? ''}
                  value={values[f.field] ?? ''}
                  disabled={busy}
                  onChange={(e) => change.setValue(f.field, e.target.value)}
                />
              </div>
            ))}
          </div>
        ) : null}
        <div className="field">
          <label className="label" htmlFor="sr-live-ref">
            근거 서류 참조
          </label>
          <input
            className="input"
            id="sr-live-ref"
            type="text"
            autoComplete="off"
            maxLength={SELLER_EVIDENCE_MAX}
            value={evidenceRef}
            disabled={busy}
            aria-describedby="sr-live-ref-h"
            placeholder="예: 사업자등록증 2026-1234"
            onChange={(e) => change.setEvidenceRef(e.target.value)}
          />
          <span className="hint" id="sr-live-ref-h">
            파일은 받지 않습니다. 비워 두어도 됩니다.
          </span>
        </div>
        <div className="banner banner-warning" id="sr-live-w">
          <i className="ic ic-alert" aria-hidden="true" />
          <div className="banner-body">
            상호나 대표자를 바꾸면 PEAKET 운영자가 판매자 정보를 다시 확인합니다(POL-039). 확인이 끝날 때까지 지금 정보가 공연 상세와 결제 화면에 보입니다.
          </div>
        </div>
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" disabled={busy} onClick={change.close}>
            요청하지 않고 닫기
          </button>
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void change.submit()}>
            {busy ? <span className="spinner" aria-hidden="true" /> : null}
            변경을 요청합니다
          </button>
        </div>
      </Modal>
    </div>
  );
}
