// SCR-048 아티스트 연결: 등록된 아티스트와 파트너가 요청한 새 이름(LCH-080).
import type { SaleReviewArtist } from '../model/sale-review';
import type { ApprovalDraft } from '../model/use-approval-draft';
import type { ReviewDesk } from '../model/use-review-desk';
import { RequestedArtistLink } from './RequestedArtistLink';

export function ArtistSection({ artists, draft, desk }: { artists: readonly SaleReviewArtist[]; draft: ApprovalDraft; desk: ReviewDesk }) {
  return (
    <div className="col" style={{ gap: 8 }}>
      <h4 className="eyebrow">아티스트 연결</h4>
      {artists.length === 0 ? <p className="t-sm muted">등록되거나 요청된 아티스트가 없습니다.</p> : null}
      <ul className="col" style={{ gap: 8, listStyle: 'none', padding: 0, margin: 0 }}>
        {artists.map((a) => (
          <li key={`${a.artistId ?? 'new'}:${a.name}`} className="card-flat pad col" style={{ gap: 6 }}>
            <span className="row between wrap" style={{ gap: 6 }}>
              <strong className="t-sm">{a.name}</strong>
              <span className={`badge${a.artistId === null ? ' badge-warning' : ''}`}>{a.artistId === null ? '새 이름 요청' : '연결됨'}</span>
            </span>
            {a.artistId === null ? <RequestedArtistLink name={a.name} chosenId={draft.resolved.artists[a.name] ?? ''} onChoose={(artistId) => draft.chooseArtist(a.name, artistId)} desk={desk} /> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
