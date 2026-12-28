'use client';
// 주문 하나의 배송지 원문을 보는 창(POL-023, ADR-0531). 여는 일과 읽는 일은 use-delivery-address가 한다.
import type { MerchDeliveryAddress, MerchOrderItem } from '@/shared/api/partner-live';
import { Modal } from '@/shared/ui/Modal';
import { addressFailure, addressName, itemText, viewableUntilText } from '../../../model/shipping-live';
import { NoticeBanner } from '../NoticeBanner';
import type { DeliveryAddressView } from './use-delivery-address';

export interface DeliveryAddressDialogProps {
  view: DeliveryAddressView;
  onRetry: () => void;
  onClose: () => void;
}

export function DeliveryAddressDialog({ view: { item, read }, onRetry, onClose }: DeliveryAddressDialogProps) {
  const failure = read.status === 'failed' ? addressFailure(read.error) : null;
  return (
    <Modal id="ship-address-live" defaultOpen labelledBy="sad-t" describedBy="sad-d" maxWidth={480} onClose={onClose}>
      <h2 className="dialog-title" id="sad-t">
        {addressName(item)}
      </h2>
      <p className="t-sm muted" style={{ overflowWrap: 'anywhere' }}>
        주문 {item.orderNumber} · {itemText(item)}
      </p>
      <div className="banner banner-info" role="note" id="sad-d">
        <i className="ic ic-shield" aria-hidden="true" />
        <div className="banner-body">{addressName(item)}를 볼 때마다 누가 언제 어느 주문을 봤는지 접속기록에 남습니다. 상품을 보내거나 거두는 일에만 써 주세요.</div>
      </div>
      <div aria-live="polite" aria-busy={read.status === 'loading'}>
        {read.status === 'loading' ? <p className="t-sm muted">배송지를 불러오는 중입니다</p> : null}
        {read.status === 'ready' ? <Address item={item} address={read.address} /> : null}
      </div>
      <NoticeBanner notice={failure && { kind: 'error', text: failure.text }} />
      <div className="dialog-actions">
        <button className="btn btn-ghost" type="button" data-modal-close>
          닫기
        </button>
        {failure?.canRetry ? (
          <button className="btn btn-primary" type="button" onClick={onRetry}>
            다시 불러오기
          </button>
        ) : null}
      </div>
    </Modal>
  );
}

function Address({ item, address }: { item: MerchOrderItem; address: MerchDeliveryAddress }) {
  return (
    <dl className="kv" style={{ overflowWrap: 'anywhere' }}>
      <dt>{item.fulfillment === 'PICKUP' ? '보내는 분' : '받는 분'}</dt>
      <dd>{address.recipientName}</dd>
      <dt>연락처</dt>
      <dd className="mono">{address.recipientPhone}</dd>
      <dt>주소</dt>
      <dd>{address.address}</dd>
      <dt>볼 수 있는 기간</dt>
      <dd>{viewableUntilText(item, address.retentionEndsAt)}</dd>
    </dl>
  );
}
