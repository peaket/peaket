import type { MerchOrderItem } from '@/shared/api/partner-live';
import { SHIP_STATUS_BADGE, SHIP_STATUS_LABEL } from '../../../model/shipping-live';

export function StatusBadges({ item }: { item: MerchOrderItem }) {
  return (
    <div className="row wrap" style={{ gap: 4 }}>
      <span className={SHIP_STATUS_BADGE[item.status]}>{SHIP_STATUS_LABEL[item.status]}</span>
      {item.escrow ? <span className="badge badge-outline">결제대금예치</span> : null}
    </div>
  );
}
