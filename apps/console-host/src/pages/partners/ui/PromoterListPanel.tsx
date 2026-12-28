// SCR-065 파트너사 목록과 상호 검색. 이름을 누르면 그 파트너를 고른다.
import { formatBp } from '../model/contracts';
import type { PromoterList, PromoterSummary } from '../model/use-promoter-list';

export function PromoterListPanel({ list }: { list: PromoterList }) {
  const { read, items } = list;
  const isSearching = list.search.trim() !== '';
  return (
    <section className="widget" aria-labelledby="h-partners">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-partners">파트너 {items ? `${items.length}곳${read.hasNextPage ? ' 이상' : ''}` : '—'}</h2>
      </div>
      <div className="widget-body" style={{ gap: 8 }}>
        <input className="input" type="search" placeholder="상호 검색" value={list.search} onChange={(e) => list.setSearch(e.target.value)} aria-label="상호 검색" />
        {read.isPending ? <p className="t-sm muted" role="status">불러오는 중…</p> : null}
        {read.isError && !items ? (
          <div className="row wrap" role="alert" style={{ gap: 8 }}>
            <p className="t-sm">파트너사 목록을 불러오지 못했습니다.</p>
            <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>다시 시도</button>
          </div>
        ) : null}
        {items?.length === 0 ? <p className="t-sm muted">{isSearching ? '이 상호의 파트너사가 없습니다.' : '등록된 파트너사가 없습니다.'}</p> : null}
        {items && items.length > 0 ? <Promoters items={items} selectedId={list.selectedId} onSelect={list.select} /> : null}
        {read.isFetchNextPageError ? <p className="t-sm" role="alert">다음 파트너사를 불러오지 못했습니다. 다시 눌러 주세요.</p> : null}
        {read.hasNextPage ? (
          <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'center' }} disabled={read.isFetchingNextPage} onClick={() => void read.fetchNextPage()}>
            {read.isFetchingNextPage ? '불러오는 중…' : '더 보기'}
          </button>
        ) : null}
      </div>
    </section>
  );
}

function Promoters({ items, selectedId, onSelect }: { items: readonly PromoterSummary[]; selectedId: string | null; onSelect(promoterId: string): void }) {
  return (
    <div className="table-wrap">
      <table className="table dense">
        <caption className="sr-only">파트너사 목록. 이름을 누르면 상세가 열립니다</caption>
        <thead>
          <tr>
            <th scope="col">파트너</th>
            <th scope="col" className="r">수수료율</th>
            <th scope="col" className="r">보증</th>
          </tr>
        </thead>
        <tbody>
          {items.map((p) => (
            <tr key={p.promoterId} className={p.promoterId === selectedId ? 'is-selected' : undefined}>
              <td>
                <button className="link fw-b" type="button" style={{ color: 'inherit', textAlign: 'left' }} aria-current={p.promoterId === selectedId} onClick={() => onSelect(p.promoterId)}>
                  {p.legalName}
                </button>
                {p.contractChangePending ? <> <span className="badge badge-warning">승인 대기</span></> : null}
              </td>
              <td className="r">{formatBp(p.commissionRateBp)}</td>
              <td className="r">{formatBp(p.guaranteeRateBp)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
