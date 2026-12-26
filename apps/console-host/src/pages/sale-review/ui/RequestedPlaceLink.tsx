// SCR-048 파트너가 요청한 새 공연장을 기존 공연장에 잇거나 새로 만들어 잇는다(LCH-080).
import { useState } from 'react';
import { saleReviewProblem } from '../model/sale-review';
import type { ApprovalDraft } from '../model/use-approval-draft';
import { ops, type ReviewDesk } from '../model/use-review-desk';
import { CreatePlaceDialog } from './CreatePlaceDialog';

const SEARCH_LIMIT = 20;

export function RequestedPlaceLink({ requestedName, draft, desk }: { requestedName: string; draft: ApprovalDraft; desk: ReviewDesk }) {
  const { setNotice, write, busy } = desk;
  const isLocked = !write || busy;
  /** 비어 있으면 요청한 이름으로 찾는다 */
  const [query, setQuery] = useState('');
  const [isCreating, setCreating] = useState(false);

  const search = async () => {
    const q = query.trim() || requestedName;
    if (q === '') return;
    try {
      const { listOpsPlaces } = await ops();
      const r = await listOpsPlaces({ q, limit: SEARCH_LIMIT });
      draft.setPlaceItems(
        (r.data.items ?? []).flatMap((p) => (typeof p.placeId === 'string' && typeof p.name === 'string' && typeof p.address === 'string' ? [{ placeId: p.placeId, name: p.name, address: p.address }] : [])),
      );
    } catch (e) {
      setNotice({ tone: 'bad', text: saleReviewProblem(e).message });
    }
  };

  return (
    <>
      <p className="t-xs muted">파트너가 요청한 새 공연장입니다. 기존 공연장을 고르거나 새로 만들어 승인과 함께 잇습니다.</p>
      <div className="row wrap" style={{ gap: 6 }}>
        <input
          className="input"
          aria-label="공연장 찾기"
          value={query === '' ? requestedName : query}
          disabled={isLocked}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button className="btn btn-outline btn-sm" type="button" disabled={isLocked} onClick={() => void search()}>찾기</button>
      </div>
      {draft.placeItems.length > 0 ? (
        <select
          className="input"
          aria-label="연결할 공연장"
          value={draft.resolved.placeId ?? ''}
          disabled={isLocked}
          onChange={(e) => draft.choosePlace(e.target.value === '' ? null : e.target.value)}
        >
          <option value="">기존 공연장 고르기</option>
          {draft.placeItems.map((p) => <option key={p.placeId} value={p.placeId}>{p.name} · {p.address}</option>)}
        </select>
      ) : null}
      <button
        className="btn btn-outline btn-sm"
        type="button"
        disabled={isLocked}
        onClick={() => { setCreating(true); setNotice(null); }}
      >
        새로 만들기
      </button>
      {isCreating ? (
        <CreatePlaceDialog
          initialName={requestedName}
          desk={desk}
          onCreated={(created) => {
            draft.setPlaceItems((prev) => [created, ...prev]);
            draft.choosePlace(created.placeId);
          }}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </>
  );
}
