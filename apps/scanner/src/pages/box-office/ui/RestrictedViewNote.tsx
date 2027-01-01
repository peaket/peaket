import { restrictedViewNotice } from "../../../features/box-office";
import type { BoxOfficeSeat } from "../../../shared/api/client";

/** 팔기 전에 시야 제한을 말하게 한다(ADR-0720). 그런 좌석이 없으면 그리지 않는다 */
export function RestrictedViewNote({ seats }: { seats: readonly BoxOfficeSeat[] }) {
  const notice = restrictedViewNotice(seats);
  return notice === undefined ? null : (
    <p className="banner banner-warning t-md">
      <i className="ic ic-alert-circle" aria-hidden="true" />
      <span className="banner-body">{notice}</span>
    </p>
  );
}
