// SCR-048 공연장·휠체어석: 요청 공연장 연결과, 승인 전에 눈으로 확인할 줄(청소년 유해·입장 게이트·휠체어석).
import { accessibleSeatingLabel, gateZoneLabel, type SaleReviewDetail } from '../model/sale-review';
import type { ApprovalDraft } from '../model/use-approval-draft';
import type { ReviewDesk } from '../model/use-review-desk';
import { RequestedPlaceLink } from './RequestedPlaceLink';

function placeBadge(isRequested: boolean, linkedName: string | null): string {
  if (!isRequested) return '등록된 공연장';
  return linkedName !== null ? '연결함' : '새 공연장 요청';
}

export function PlaceSection({ detail, draft, desk }: { detail: SaleReviewDetail; draft: ApprovalDraft; desk: ReviewDesk }) {
  const canCheckSeating = desk.write && detail.accessibleSeating !== null && (detail.status === 'SUBMITTED' || detail.status === 'REJECTED');
  return (
    <div className="col" style={{ gap: 8 }}>
      <h4 className="eyebrow">공연장·휠체어석</h4>
      <p className="t-sm">
        {draft.selectedPlaceName ?? detail.placeName ?? '공연장 미정'} <span className="badge">{placeBadge(detail.requestedPlace, draft.selectedPlaceName)}</span>
      </p>
      {detail.requestedPlace ? <RequestedPlaceLink requestedName={detail.placeName ?? ''} draft={draft} desk={desk} /> : null}
      <p className={detail.youthHarmlessDeclaredAt ? 't-sm' : 't-sm fw-b'}>
        {detail.youthHarmlessDeclaredAt ? '청소년 유해 공연: 파트너가 해당 없음으로 답함' : '청소년 유해 공연인지 묻기 전에 등록한 공연입니다. 승인 전에 확인해 주세요'}
      </p>
      {gateZoneLabel(detail.gateZoneGaps) ? <p className="t-sm fw-b">{gateZoneLabel(detail.gateZoneGaps)}</p> : null}
      <p className="t-sm" data-accessible-check={String(detail.accessibleSeatingCheck)}>{accessibleSeatingLabel(detail.accessibleSeating)}</p>
      {detail.accessibleSeating?.shortfallReason ? <p className="t-xs muted">부족 이유: {detail.accessibleSeating.shortfallReason}{detail.accessibleSeating.note ? ` · ${detail.accessibleSeating.note}` : ''}</p> : null}
      {canCheckSeating ? (
        <label className="check-row t-sm" htmlFor="sr-seating-checked">
          <input className="cb" type="checkbox" id="sr-seating-checked" checked={draft.seatingChecked} disabled={desk.busy} onChange={(ev) => draft.setSeatingChecked(ev.target.checked)} />
          휠체어석 줄이 좌석맵·파트너 확인과 맞는지 봤습니다(승인과 함께 남깁니다)
        </label>
      ) : null}
    </div>
  );
}
