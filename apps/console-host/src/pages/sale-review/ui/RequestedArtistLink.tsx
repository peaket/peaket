// SCR-048 파트너가 요청한 새 이름 하나를 기존 아티스트에 잇거나 새로 만들어 잇는다(LCH-080).
import { useState, type FormEvent } from 'react';
import { useDirectorySearch } from '../model/use-directory-search';
import { ops, type ReviewDesk } from '../model/use-review-desk';
import { CreateArtistDialog, type ArtistItem } from './CreateArtistDialog';

const SEARCH_LIMIT = 20;

async function findArtists(q: string): Promise<ArtistItem[]> {
  const { listOpsArtists } = await ops();
  const r = await listOpsArtists({ q, limit: SEARCH_LIMIT });
  return (r.data.items ?? []).flatMap((a) => (typeof a.artistId === 'string' && typeof a.name === 'string' ? [{ artistId: a.artistId, name: a.name }] : []));
}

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
  const [isCreating, setCreating] = useState(false);
  const { found, isSearching, problem, search, prepend } = useDirectorySearch(findArtists);

  return (
    <>
      <form
        className="row wrap"
        style={{ gap: 6 }}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void search(query);
        }}
      >
        <input className="input" style={{ flex: 1, minWidth: 160 }} aria-label={`${name} 아티스트 찾기`} value={query} maxLength={50} disabled={isLocked} onChange={(e) => setQuery(e.target.value)} />
        <button className="btn btn-outline btn-sm" type="submit" disabled={isLocked || isSearching || query.trim() === ''}>
          {isSearching ? '찾는 중…' : '찾기'}
        </button>
        <button
          className="btn btn-outline btn-sm"
          type="button"
          disabled={isLocked}
          onClick={() => {
            setCreating(true);
            setNotice(null);
          }}
        >
          새로 만들기
        </button>
      </form>
      {problem ? <p className="error-msg" role="alert">{problem}</p> : null}
      {found && found.items.length === 0 ? <p className="hint" role="status">&apos;{found.q}&apos;에 맞는 아티스트가 없습니다. 다른 이름으로 찾거나 새로 만드세요.</p> : null}
      {found && found.items.length > 0 ? (
        <select className="input" aria-label={`${name} 연결할 아티스트`} value={chosenId} disabled={isLocked} onChange={(e) => onChoose(e.target.value)}>
          <option value="">기존 아티스트 고르기</option>
          {found.items.map((x) => <option key={x.artistId} value={x.artistId}>{x.name}</option>)}
        </select>
      ) : null}
      {isCreating ? (
        <CreateArtistDialog
          name={name}
          desk={desk}
          onCreated={(created) => {
            prepend(created);
            onChoose(created.artistId);
          }}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </>
  );
}
