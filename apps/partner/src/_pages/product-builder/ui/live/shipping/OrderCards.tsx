// 휴대폰의 주문 카드(보드 SCR-023-m). 주문과 배송지 보기, 반품 도착 확인만 한다(d5 §3.9). 개인정보는 표와 같은 만큼만 보인다
import type { MerchOrderItem } from '@/shared/api/partner-live';
import { RETURN_REASON_LABEL, addressName, canConfirmReturn, carrierLabel, hasDeliveryAddress, itemText, recipientText, returnRefundText, returnTrackingText } from '../../../model/shipping-live';
import { StatusBadges } from './StatusBadges';

export interface OrderCardsProps {
  items: readonly MerchOrderItem[];
  onViewAddress: (item: MerchOrderItem) => void;
  onArrive: (item: MerchOrderItem) => void;
}

export function OrderCards({ items, onViewAddress, onArrive }: OrderCardsProps) {
  return (
    <ul className="col md:hidden" style={{ gap: 12 }} aria-label="배송·반품 주문 목록, 동의 범위 항목만 가려서 표시">
      {items.map((o) => (
        <li key={o.itemId}>
          <article className="card col" style={{ padding: '14px 16px', gap: 10 }} aria-labelledby={`so-${o.itemId}`}>
            <div className="col" style={{ gap: 4 }}>
              <h3 className="t-md fw-b" id={`so-${o.itemId}`} style={{ overflowWrap: 'anywhere' }}>
                {itemText(o)}
              </h3>
              <span className="mono t-xs muted" style={{ overflowWrap: 'anywhere' }}>
                {o.orderNumber}
              </span>
              <StatusBadges item={o} />
            </div>
            <dl className="kv" style={{ overflowWrap: 'anywhere' }}>
              <dt>받는 분</dt>
              <dd>{recipientText(o)}</dd>
              <dt>송장</dt>
              <dd>{o.trackingNo ? `${carrierLabel(o.trackingCarrier)} ${o.trackingNo}` : '—'}</dd>
              {o.returnReason ? (
                <>
                  <dt>반품 사유</dt>
                  <dd>{RETURN_REASON_LABEL[o.returnReason]}</dd>
                </>
              ) : null}
              {returnRefundText(o) ? (
                <>
                  <dt>환급</dt>
                  <dd>{returnRefundText(o)}</dd>
                </>
              ) : null}
              {o.returnTrackingNo ? (
                <>
                  <dt>반품 송장</dt>
                  <dd>{returnTrackingText(o)}</dd>
                </>
              ) : null}
            </dl>
            {hasDeliveryAddress(o) ? (
              <button className="btn btn-outline btn-lg btn-block" type="button" aria-haspopup="dialog" onClick={() => onViewAddress(o)}>
                {addressName(o)} 보기
              </button>
            ) : null}
            {canConfirmReturn(o) ? (
              <button className="btn btn-primary btn-lg btn-block" type="button" aria-haspopup="dialog" onClick={() => onArrive(o)}>
                반품 도착 확인
              </button>
            ) : null}
          </article>
        </li>
      ))}
    </ul>
  );
}
