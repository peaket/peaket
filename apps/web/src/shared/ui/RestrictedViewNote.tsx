// 고른 좌석에 시야 제한석이 있으면 알린다(ADR-0720 결정 1). 없으면 그리지 않는다.
import { restrictedViewNotice, type SeatWithView } from '../lib/restricted-view';

export function RestrictedViewNote({ seats }: { seats: readonly SeatWithView[] }) {
  const notice = restrictedViewNotice(seats);
  return notice ? (
    <p className="banner banner-warning t-sm">
      <i className="ic ic-alert-circle" aria-hidden="true" />
      <span className="banner-body">{notice}</span>
    </p>
  ) : null;
}
