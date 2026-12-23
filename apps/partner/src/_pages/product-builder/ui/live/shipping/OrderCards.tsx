// 휴대폰의 주문 카드(보드 SCR-023-m). 주문 보기와 반품 도착 확인만 한다(d5 §3.9). 개인정보는 표와 같은 만큼만 보인다
import type { MerchOrderItem } from '@/shared/api/partner-live';
import { RETURN_REASON_LABEL, canConfirmReturn, carrierLabel, itemText, recipientText } from '../../../model/shipping-live';
import { StatusBadges } from './StatusBadges';

export function OrderCards({ items, onArrive }: { items: readonly MerchOrderItem[]; onArrive: (item: MerchOrderItem) => void }) {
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
                {o.orderId}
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
              {o.returnTrackingNo ? (
                <>
                  <dt>반품 송장</dt>
                  <dd>{o.returnTrackingNo}</dd>
                </>
              ) : null}
            </dl>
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
