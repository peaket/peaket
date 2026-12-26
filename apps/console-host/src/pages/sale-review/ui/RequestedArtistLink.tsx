// SCR-048 파트너가 요청한 새 이름 하나를 기존 아티스트에 잇거나 새로 만들어 잇는다(LCH-080).
import { useState } from 'react';
import { saleReviewProblem } from '../model/sale-review';
import { ops, type ReviewDesk } from '../model/use-review-desk';
import { CreateArtistDialog, type ArtistItem } from './CreateArtistDialog';

const SEARCH_LIMIT = 20;

export interface RequestedArtistLinkProps {
  name: string;
  /** 고른 아티스트. 아직이면 빈 글 */
  chosenId: string;
  onChoose(artistId: string): void;
  desk: ReviewDesk;
}

export function RequestedArtistLink({ name, chosenId, onChoose, desk }: RequestedArtistLinkProps) {
  const { setNotice, write, busy } = desk;
  const isLocked = !write || busy;
  const [query, setQuery] = useState(name);
  const [items, setItems] = useState<ArtistItem[]>([]);
  const [isCreating, setCreating] = useState(false);

  const search = async () => {
    const q = query.trim();
    if (q === '') return;
    try {
      const { listOpsArtists } = await ops();
      const r = await listOpsArtists({ q, limit: SEARCH_LIMIT });
      setItems((r.data.items ?? []).flatMap((a) => (typeof a.artistId === 'string' && typeof a.name === 'string' ? [{ artistId: a.artistId, name: a.name }] : [])));
    } catch (e) {
      setNotice({ tone: 'bad', text: saleReviewProblem(e).message });
    }
  };

  return (
    <>
      <div className="row wrap" style={{ gap: 6 }}>
        <input
          className="input"
          aria-label={`${name} 아티스트 찾기`}
          value={query}
          disabled={isLocked}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button className="btn btn-outline btn-sm" type="button" disabled={isLocked} onClick={() => void search()}>찾기</button>
      </div>
      {items.length > 0 ? (
        <select
          className="input"
          aria-label={`${name} 연결할 아티스트`}
          value={chosenId}
          disabled={isLocked}
          onChange={(e) => onChoose(e.target.value)}
        >
          <option value="">기존 아티스트 고르기</option>
          {items.map((x) => <option key={x.artistId} value={x.artistId}>{x.name}</option>)}
        </select>
      ) : null}
      <button className="btn btn-outline btn-sm" type="button" disabled={isLocked} onClick={() => { setCreating(true); setNotice(null); }}>새로 만들기</button>
      {isCreating ? (
        <CreateArtistDialog
          name={name}
          desk={desk}
          onCreated={(created) => {
            setItems((prev) => [created, ...prev]);
            onChoose(created.artistId);
          }}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </>
  );
}
