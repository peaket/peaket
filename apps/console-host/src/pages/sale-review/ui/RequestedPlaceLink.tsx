// SCR-048 파트너가 요청한 새 공연장을 기존 공연장에 잇거나 새로 만들어 잇는다(LCH-080).
import { useState, type FormEvent } from 'react';
import type { ApprovalDraft, PlaceItem } from '../model/use-approval-draft';
import { useDirectorySearch } from '../model/use-directory-search';
import { ops, type ReviewDesk } from '../model/use-review-desk';
import { CreatePlaceDialog } from './CreatePlaceDialog';

const SEARCH_LIMIT = 20;

async function findPlaces(q: string): Promise<PlaceItem[]> {
  const { listOpsPlaces } = await ops();
  const r = await listOpsPlaces({ q, limit: SEARCH_LIMIT });
  // 문 닫은 공연장에는 이을 수 없다(서버가 승인에서 막는다)
  return (r.data.items ?? []).flatMap((p) => (typeof p.placeId === 'string' && typeof p.name === 'string' && typeof p.address === 'string' && p.status !== 'CLOSED' ? [{ placeId: p.placeId, name: p.name, address: p.address }] : []));
}

export interface RequestedPlaceLinkProps {
  requestedName: string;
  requestedAddress: string;
  draft: ApprovalDraft;
  desk: ReviewDesk;
}

export function RequestedPlaceLink({ requestedName, requestedAddress, draft, desk }: RequestedPlaceLinkProps) {
  const { setNotice, write, busy } = desk;
  const isLocked = !write || busy;
  const [query, setQuery] = useState(requestedName);
  const [isCreating, setCreating] = useState(false);
  const { found, isSearching, problem, search, prepend } = useDirectorySearch(findPlaces);

  return (
    <>
      <p className="t-xs muted">파트너가 요청한 새 공연장입니다. 기존 공연장을 고르거나 새로 만들어 승인과 함께 잇습니다.</p>
      {requestedAddress ? <p className="t-sm">파트너가 적은 주소: {requestedAddress}</p> : null}
      <form
        className="row wrap"
        style={{ gap: 6 }}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void search(query);
        }}
      >
        <input className="input" style={{ flex: 1, minWidth: 160 }} aria-label="공연장 찾기" value={query} maxLength={50} disabled={isLocked} onChange={(e) => setQuery(e.target.value)} />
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
      {found && found.items.length === 0 ? <p className="hint" role="status">&apos;{found.q}&apos;에 맞는 공연장이 없습니다. 다른 이름으로 찾거나 새로 만드세요.</p> : null}
      {found && found.items.length > 0 ? (
        <select className="input" aria-label="연결할 공연장" value={draft.resolved.placeId ?? ''} disabled={isLocked} onChange={(e) => draft.setSelectedPlace(found.items.find((p) => p.placeId === e.target.value) ?? null)}>
          <option value="">기존 공연장 고르기</option>
          {found.items.map((p) => <option key={p.placeId} value={p.placeId}>{p.name} · {p.address}</option>)}
        </select>
      ) : null}
      {isCreating ? (
        <CreatePlaceDialog
          initialName={requestedName}
          initialAddress={requestedAddress}
          desk={desk}
          onCreated={(created) => {
            prepend(created);
            draft.setSelectedPlace(created);
          }}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </>
  );
}
