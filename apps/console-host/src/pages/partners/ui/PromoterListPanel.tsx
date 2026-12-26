// SCR-065 파트너사 목록과 상호 검색. 이름을 누르면 그 파트너를 고른다.
import { formatBp } from '../model/contracts';
import type { PromoterList } from '../model/use-promoter-list';

export function PromoterListPanel({ list }: { list: PromoterList }) {
  const { read } = list;
  const items = read.data;
  return (
    <section className="widget" aria-labelledby="h-partners">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-partners">파트너 {items ? `${items.length}곳` : '—'}</h2>
      </div>
      <div className="widget-body" style={{ gap: 8 }}>
        <input className="input" placeholder="상호 검색" value={list.search} onChange={(e) => list.setSearch(e.target.value)} aria-label="상호 검색" />
        {read.isPending ? <p className="t-sm muted">불러오는 중…</p> : null}
        {read.isError && !items ? <p className="t-sm" role="alert">파트너사 목록을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.</p> : null}
        {items?.length === 0 ? <p className="t-sm muted">등록된 파트너사가 없습니다.</p> : null}
        {items && items.length > 0 ? (
          <div className="table-wrap">
            <table className="table dense">
              <caption className="sr-only">파트너사 목록. 이름을 누르면 오른쪽에 상세가 열립니다</caption>
              <thead>
                <tr>
                  <th scope="col">파트너</th>
                  <th scope="col" className="r">수수료율</th>
                  <th scope="col" className="r">보증</th>
                </tr>
              </thead>
              <tbody>
                {items.map((p) => (
                  <tr key={p.promoterId} className={p.promoterId === list.selectedId ? 'is-selected' : undefined}>
                    <td>
                      <button className="link fw-b" type="button" style={{ color: 'inherit' }} aria-current={p.promoterId === list.selectedId} onClick={() => list.select(p.promoterId)}>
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
        ) : null}
      </div>
    </section>
  );
}
