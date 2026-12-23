'use client';
import { CARRIERS, carrierLabel, itemText, orderTail } from '../../../model/shipping-live';
import { NoticeBanner, type Notice } from '../NoticeBanner';
import type { Invoice } from './use-invoice';

export function InvoiceForm({ invoice, notice }: { invoice: Invoice; notice: Notice | null }) {
  const { choices, target, errors, isSending } = invoice;
  return (
    <form
      className="col"
      style={{ gap: 14 }}
      aria-labelledby="h-inv"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        invoice.submit();
      }}
    >
      <div className="field">
        <label className="label" htmlFor="inv-order">
          주문
        </label>
        <div className="input-group input-group-sm">
          <select
            id="inv-order"
            style={{ width: '100%', minWidth: 0 }}
            value={target?.itemId ?? ''}
            disabled={isSending}
            onChange={(e) => invoice.pick(e.target.value)}
            aria-describedby="inv-order-h"
            aria-invalid={errors.order ? true : undefined}
          >
            <option value="">{choices.length > 0 ? '주문 고르기' : '지금 목록에는 송장을 넣을 주문이 없습니다'}</option>
            {choices.map((o) => (
              <option key={o.itemId} value={o.itemId}>
                {itemText(o)} · 주문 {orderTail(o.orderId)}
              </option>
            ))}
          </select>
          <i className="ic ic-chevron-down ic-16" aria-hidden="true" />
        </div>
        <span className="hint" id="inv-order-h">
          {target?.trackingNo
            ? `지금 등록된 송장은 ${carrierLabel(target.trackingCarrier)} ${target.trackingNo}입니다. 등록하면 새 송장으로 바뀝니다.`
            : '위 목록에 불러온 주문만 고를 수 있습니다. 주문 번호는 끝자리를 보입니다.'}
        </span>
        {errors.order ? <span className="error-msg">{errors.order}</span> : null}
      </div>
      <div className="row wrap" style={{ gap: 12, alignItems: 'flex-end' }}>
        <div className="field" style={{ width: 180 }}>
          <label className="label" htmlFor="inv-courier">
            택배사
          </label>
          <div className="input-group input-group-sm">
            <select id="inv-courier" value={invoice.carrier} disabled={isSending} onChange={(e) => invoice.setCarrier(e.target.value)}>
              {CARRIERS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
            <i className="ic ic-chevron-down ic-16" aria-hidden="true" />
          </div>
          {errors.carrier ? <span className="error-msg">{errors.carrier}</span> : null}
        </div>
        <div className="field grow">
          <label className="label" htmlFor="inv-no">
            송장 번호
          </label>
          <input
            className="input input-sm"
            id="inv-no"
            ref={invoice.trackingRef}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={invoice.trackingNo}
            readOnly={isSending}
            onChange={(e) => invoice.setTrackingNo(e.target.value)}
            aria-invalid={errors.trackingNo ? true : undefined}
            aria-describedby={errors.trackingNo ? 'inv-no-e' : undefined}
          />
          {errors.trackingNo ? (
            <span className="error-msg" id="inv-no-e">
              {errors.trackingNo}
            </span>
          ) : null}
        </div>
        <button className="btn btn-primary" type="submit" aria-busy={isSending} aria-disabled={isSending}>
          {isSending ? <span className="spinner" aria-hidden="true" /> : null}
          송장 등록하기
        </button>
      </div>
      <NoticeBanner notice={notice} />
      <p className="t-xs muted">결제대금예치 주문은 송장을 등록하면 결제사에도 배송 정보가 전해집니다.</p>
    </form>
  );
}
