// SCR-066 예매 제한이 걸린 계정의 안내.
import { kstDateTime, type FanRestriction } from '../model/fans';

export function BookingRestrictionNotice({ restriction }: { restriction: FanRestriction }) {
  return (
    <div className="banner banner-warning" role="status">
      <div className="banner-body">
        <span className="banner-title">예매 제한이 걸려 있습니다</span>
        사유 {restriction.reasonCode} · {kstDateTime(restriction.startsAt)} ~ {kstDateTime(restriction.endsAt)} · 소명 기한 {kstDateTime(restriction.appealDueAt)}
      </div>
    </div>
  );
}
