// SCR-048 공연장 연결: 등록된 공연장이거나, 파트너가 요청한 새 공연장을 잇는다.
import { Link } from 'react-router';
import type { SaleReviewDetail } from '../model/sale-review';
import { searchNamesHref } from '../model/search-names';
import type { ApprovalDraft } from '../model/use-approval-draft';
import type { ReviewDesk } from '../model/use-review-desk';
import { RequestedPlaceLink } from './RequestedPlaceLink';

function placeBadge(isRequested: boolean, linkedName: string | null): string {
  if (!isRequested) return '등록된 공연장';
  return linkedName !== null ? '연결함' : '새 공연장 요청';
}

export interface PlaceSectionProps {
  detail: SaleReviewDetail;
  draft: ApprovalDraft;
  canDecide: boolean;
  desk: ReviewDesk;
}

export function PlaceSection({ detail, draft, canDecide, desk }: PlaceSectionProps) {
  return (
    <div className="card-flat pad col" style={{ gap: 6 }}>
      <span className="row between wrap" style={{ gap: 6 }}>
        <strong className="t-sm">{draft.selectedPlaceName ?? detail.placeName ?? '공연장 미정'}</strong>
        <span className="row" style={{ gap: 8 }}>
          <span className={`badge${detail.requestedPlace ? ' badge-warning' : ''}`}>{placeBadge(detail.requestedPlace, draft.selectedPlaceName)}</span>
          {!detail.requestedPlace && detail.placeName ? (
            <Link className="link-more t-xs" to={searchNamesHref('place', detail.placeName)}>
              공연장 고치기
            </Link>
          ) : null}
        </span>
      </span>
      {detail.requestedPlace && canDecide ? <RequestedPlaceLink requestedName={detail.placeName ?? ''} requestedAddress={detail.requestedPlaceAddress ?? ''} draft={draft} desk={desk} /> : null}
    </div>
  );
}
