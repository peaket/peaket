// 태블릿·데스크톱의 주문 표. 휴대폰은 OrderCards다
import type { MerchOrderItem } from '@/shared/api/partner-live';
import { RETURN_REASON_LABEL, canConfirmReturn, canRegisterInvoice, canRejectReturn, carrierLabel, hasDeliveryAddress, itemText, recipientText } from '../../../model/shipping-live';
import { StatusBadges } from './StatusBadges';

export interface OrderTableProps {
  items: readonly MerchOrderItem[];
  isInvoiceBusy: boolean;
  onViewAddress: (item: MerchOrderItem) => void;
  onInvoice: (itemId: string) => void;
  onArrive: (item: MerchOrderItem) => void;
  onReject: (item: MerchOrderItem) => void;
}

export function OrderTable({ items, isInvoiceBusy, onViewAddress, onInvoice, onArrive, onReject }: OrderTableProps) {
  return (
    <div className="table-wrap table-scroll max-md:hidden" role="region" aria-label="배송·반품 주문 표" tabIndex={0}>
      <table className="table dense" style={{ minWidth: 960 }}>
        <caption className="sr-only">배송·반품 주문 항목, 동의 범위 항목만 가려서 표시</caption>
        <thead>
          <tr>
            <th scope="col">주문 상품·수량 · 주문 번호</th>
            <th scope="col">받는 분 · 연락처</th>
            <th scope="col">상태</th>
            <th scope="col">송장</th>
            <th scope="col">
              <span className="sr-only">처리</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((o) => (
            <tr key={o.itemId}>
              <td>
                <div className="col" style={{ gap: 2 }}>
                  <span className="fw-b">{itemText(o)}</span>
                  <span className="mono t-xs muted">{o.orderNumber}</span>
                </div>
              </td>
              <td>
                <div className="col" style={{ gap: 4, alignItems: 'flex-start' }}>
                  <span className={o.recipient ? undefined : 'muted'}>{recipientText(o)}</span>
                  {hasDeliveryAddress(o) ? (
                    <button className="btn btn-outline btn-sm" type="button" aria-haspopup="dialog" onClick={() => onViewAddress(o)}>
                      배송지 보기
                    </button>
                  ) : null}
                </div>
              </td>
              <td>
                <StatusBadges item={o} />
                {o.returnReason ? <span className="t-xs muted">{RETURN_REASON_LABEL[o.returnReason]}</span> : null}
              </td>
              <td>
                {o.trackingNo ? (
                  <div className="col" style={{ gap: 2 }}>
                    <span className="mono t-xs">
                      {carrierLabel(o.trackingCarrier)} {o.trackingNo}
                    </span>
                    {o.returnTrackingNo ? <span className="t-xs muted">반품 송장 {o.returnTrackingNo}</span> : null}
                  </div>
                ) : (
                  <span className="muted">—</span>
                )}
              </td>
              <td>
                <div className="row" style={{ gap: 6 }}>
                  {canRegisterInvoice(o) ? (
                    <button className="btn btn-outline btn-sm" type="button" disabled={isInvoiceBusy} onClick={() => onInvoice(o.itemId)}>
                      송장 등록
                    </button>
                  ) : null}
                  {canConfirmReturn(o) ? (
                    <button className="btn btn-primary btn-sm" type="button" aria-haspopup="dialog" onClick={() => onArrive(o)}>
                      반품 도착 확인
                    </button>
                  ) : null}
                  {canRejectReturn(o) ? (
                    <button className="btn btn-danger-outline btn-sm" type="button" aria-haspopup="dialog" onClick={() => onReject(o)}>
                      거절
                    </button>
                  ) : null}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
