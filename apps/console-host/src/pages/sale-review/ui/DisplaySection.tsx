// SCR-048 표시 사항: 승인 전에 눈으로 볼 줄(청소년 유해·입장 게이트·휠체어석, FR-023).
import { shortfallLabel } from '../model/labels';
import { accessibleSeatingLabel, gateZoneLabel, type SaleReviewDetail } from '../model/sale-review';

export function DisplaySection({ detail }: { detail: SaleReviewDetail }) {
  const { accessibleSeating: seating } = detail;
  const gateZones = gateZoneLabel(detail.gateZoneGaps);
  return (
    <>
      <p className={detail.youthHarmlessDeclaredAt ? 't-sm' : 't-sm fw-b'}>
        {detail.youthHarmlessDeclaredAt ? '청소년 유해 공연: 파트너가 해당 없음으로 답함' : '청소년 유해 공연인지 묻기 전에 등록한 공연입니다. 승인 전에 확인해 주세요'}
      </p>
      {gateZones ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body">{gateZones}. 파트너가 좌석맵을 고치도록 반려해 주세요</div>
        </div>
      ) : null}
      <p className="t-sm">
        {accessibleSeatingLabel(seating)}
        {seating?.shortfallReason ? ` · 이유: ${shortfallLabel(seating.shortfallReason)}${seating.note ? `(${seating.note})` : ''}` : ''}
      </p>
      <p className="hint">휠체어석 기준을 지키는 책임은 공연장에 있습니다. 판매 승인에서는 파트너의 확인과 이유가 좌석맵과 맞는지만 봅니다.</p>
    </>
  );
}
