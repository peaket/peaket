'use client';
// 반품 송장 등록·고치기(openapi putPartnerMerchOrderItemReturnShipment, ADR-0630). 넣지 않아도 도착은 확인할 수 있다.
// 멱등 키가 없는 쓰기라 창을 연 때의 판(If-Match)으로 보낸다. 다른 사람이 먼저 고쳤으면 창을 닫고 지금 송장을 다시 보인다.
import { useState } from 'react';
import { putReturnShipment, type MerchOrderItem } from '@/shared/api/partner-live';
import { isAnswerLost } from '@/shared/api/problem';
import { useSending } from '@/shared/lib/use-sending';
import { Modal } from '@/shared/ui/Modal';
import { CARRIERS, checkInvoice, itemText, lostText, refusalText, type InvoiceCheck } from '../../../model/shipping-live';
import type { ArrivalDialogProps } from './ReturnDialogs';

export type ReturnInvoiceDialogProps = Omit<ArrivalDialogProps, 'keys'>;

const firstCarrierOf = (item: MerchOrderItem): string => CARRIERS.find((c) => c.code === item.returnTrackingCarrier)?.code ?? CARRIERS[0]!.code;

export function ReturnInvoiceDialog({ item, refresh, say, onClose }: ReturnInvoiceDialogProps) {
  const { isSending, send } = useSending();
  const [carrier, setCarrier] = useState(() => firstCarrierOf(item));
  const [trackingNo, setTrackingNo] = useState(item.returnTrackingNo ?? '');
  const [errors, setErrors] = useState<InvoiceCheck['errors']>({});

  async function register() {
    const check = checkInvoice(carrier, trackingNo);
    setErrors(check.errors);
    if (!check.ok) return;
    say(null);
    try {
      await putReturnShipment(item.itemId, { carrier, trackingNo: trackingNo.trim() }, item.version);
      say({ kind: 'ok', text: '반품 송장을 등록했습니다. 구매자도 주문 상세에서 봅니다.' });
    } catch (e) {
      say({ kind: 'error', text: isAnswerLost(e) ? lostText(e, '반품 송장 등록') : refusalText(e, '반품 송장을 등록하지 못했습니다. 잠시 뒤 다시 시도해 주세요.') });
    }
    onClose();
    void refresh();
  }

  return (
    <Modal id="return-invoice-live" defaultOpen labelledBy="ri-t" describedBy="ri-d" maxWidth={480} persistent={isSending} onClose={onClose}>
      <h2 className="dialog-title" id="ri-t">
        반품 송장
      </h2>
      <p className="t-sm muted" id="ri-d">
        주문 {item.orderNumber} · {itemText(item)}. 함께 요청한 상품에 같은 송장이 적힙니다. 송장이 없어도 도착을 확인할 수 있습니다.
      </p>
      <form
        className="col"
        style={{ gap: 14 }}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void send(register);
        }}
      >
        <div className="field">
          <label className="label" htmlFor="ri-courier">
            택배사
          </label>
          <div className="input-group input-group-sm">
            <select id="ri-courier" style={{ width: '100%' }} value={carrier} disabled={isSending} onChange={(e) => setCarrier(e.target.value)}>
              {CARRIERS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
            <i className="ic ic-chevron-down ic-16" aria-hidden="true" />
          </div>
        </div>
        <div className="field">
          <label className="label" htmlFor="ri-no">
            송장 번호
          </label>
          <input
            className="input input-sm"
            id="ri-no"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={trackingNo}
            readOnly={isSending}
            onChange={(e) => setTrackingNo(e.target.value)}
            aria-invalid={errors.trackingNo ? true : undefined}
            aria-describedby={errors.trackingNo ? 'ri-no-e' : undefined}
          />
          {errors.trackingNo ? (
            <span className="error-msg" id="ri-no-e">
              {errors.trackingNo}
            </span>
          ) : null}
        </div>
        <div className="dialog-actions">
          <button className="btn btn-ghost" type="button" disabled={isSending} onClick={onClose}>
            닫기
          </button>
          <button className="btn btn-primary" type="submit" disabled={isSending} aria-busy={isSending}>
            {isSending ? <span className="spinner" aria-hidden="true" /> : null}
            반품 송장 등록하기
          </button>
        </div>
      </form>
    </Modal>
  );
}
