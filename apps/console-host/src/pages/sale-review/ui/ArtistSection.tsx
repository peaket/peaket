// SCR-048 아티스트 연결: 등록된 아티스트와 파트너가 요청한 새 이름(LCH-080).
import { Link } from 'react-router';
import type { SaleReviewArtist } from '../model/sale-review';
import type { ApprovalDraft } from '../model/use-approval-draft';
import type { ReviewDesk } from '../model/use-review-desk';
import { searchNamesHref } from '../model/search-names';
import { RequestedArtistLink } from './RequestedArtistLink';

export interface ArtistSectionProps {
  artists: readonly SaleReviewArtist[];
  draft: ApprovalDraft;
  canDecide: boolean;
  desk: ReviewDesk;
}

export function ArtistSection({ artists, draft, canDecide, desk }: ArtistSectionProps) {
  if (artists.length === 0) return <p className="t-sm muted">등록되거나 요청된 아티스트가 없습니다.</p>;
  return (
    <ul className="col" style={{ gap: 8, listStyle: 'none', padding: 0, margin: 0 }} aria-label="아티스트">
      {artists.map((a) => {
        const isRequested = a.artistId === null;
        return (
          <li key={`${a.artistId ?? 'new'}:${a.name}`} className="card-flat pad col" style={{ gap: 6 }}>
            <span className="row between wrap" style={{ gap: 6 }}>
              <strong className="t-sm">{a.name}</strong>
              {isRequested ? (
                <span className="badge badge-warning">새 이름 요청</span>
              ) : (
                <Link className="link-more t-xs" to={searchNamesHref('artist', a.name)}>
                  다른 이름 보기
                </Link>
              )}
            </span>
            {isRequested && canDecide ? <RequestedArtistLink name={a.name} chosenId={draft.resolved.artists[a.name] ?? ''} onChoose={(artistId) => draft.chooseArtist(a.name, artistId)} desk={desk} /> : null}
          </li>
        );
      })}
    </ul>
  );
}
