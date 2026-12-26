// SCR-066 팬 계정 찾기 폼. 이름·전화번호로는 찾지 않는다.
import type { FanSearch } from '../model/use-fan-search';

export function FanSearchForm({ search }: { search: FanSearch }) {
  const { query, setQuery, searching, searchNote, notice, submitSearch } = search;
  return (
    <form className="widget" role="search" aria-label="팬 계정 찾기" onSubmit={(e) => void submitSearch(e)}>
      <div className="widget-body" style={{ padding: 16 }}>
        <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
          <div className="field" style={{ width: 520, maxWidth: '100%' }}>
            <label className="label" htmlFor="fan-q">
              주문번호·예매번호·회원 코드
            </label>
            <div className="input-group">
              <i className="ic ic-search" aria-hidden="true" />
              <input id="fan-q" type="search" value={query} autoComplete="off" aria-describedby="fan-q-h" onChange={(e) => setQuery(e.target.value)} />
            </div>
            <span className="hint" id="fan-q-h">
              이름·전화번호로는 찾지 않습니다. 회원 코드 모양(예 PK7-42Q9)이 아니면 주문번호 다음 예매번호로 확인합니다
            </span>
          </div>
          <button className="btn btn-primary" type="submit" style={{ height: 48, marginTop: 25 }} disabled={searching}>
            {searching ? '찾는 중…' : '찾기'}
          </button>
        </div>
        {searchNote ? (
          <p className="t-sm muted" role="status">
            {searchNote}
          </p>
        ) : null}
        {notice ? (
          <p className="banner banner-danger" role="alert">
            {notice}
          </p>
        ) : null}
      </div>
    </form>
  );
}
