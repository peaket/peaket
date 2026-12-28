// SCR-048 결과가 없었던 검색어의 주간 목록(search.md §11, ADR-0414). 다른 이름을 더할 거리다.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { kstDate } from '@/shared/lib/kst';
import { mondayOf, weekBefore } from '../model/search-names';
import { zeroResultQuery } from '../model/search-names-queries';

/** 주가 끝나고 30일이 지나면 그 주 목록은 지워진다 */
const WEEKS = [1, 2, 3, 4];

const weekLabel = (monday: string): string => `${kstDate(`${monday}T00:00:00+09:00`)}부터 한 주`;

export function ZeroResultQueries({ onPick }: { onPick(query: string): void }) {
  const [weekStart, setWeekStart] = useState(() => weekBefore(mondayOf(Date.now()), 1));
  const read = useQuery(zeroResultQuery(weekStart));
  const { data } = read;
  return (
    <section className="widget" aria-labelledby="sr-zero">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="sr-zero">결과가 없었던 검색어</h2>
      </div>
      <div className="widget-body">
        <label className="field">
          <span className="label">주</span>
          <select className="input" value={weekStart} onChange={(e) => setWeekStart(e.target.value)}>
            {WEEKS.map((n) => {
              const monday = weekBefore(mondayOf(Date.now()), n);
              return <option key={monday} value={monday}>{weekLabel(monday)}{n === 1 ? '(지난주)' : ''}</option>;
            })}
          </select>
        </label>
        {read.isPending ? <p className="t-sm muted" role="status">불러오는 중…</p> : null}
        {read.isLoadingError ? (
          <div className="col" style={{ gap: 8, alignItems: 'flex-start' }}>
            <p className="t-sm" role="alert">검색어 목록을 읽지 못했습니다.</p>
            <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>다시 시도</button>
          </div>
        ) : null}
        {data?.items.length === 0 ? <p className="t-sm muted">이 주에 {data.minCount}번 이상 결과가 없었던 검색어가 없습니다.</p> : null}
        {data && data.items.length > 0 ? (
          <>
            <p className="t-xs muted">누르면 그 말로 아티스트·공연장을 찾습니다. {data.minCount}번 이상 결과가 없었던 검색어를 많은 차례로 50개까지 보입니다.</p>
            <ul className="sr-rows" aria-label="결과가 없었던 검색어">
              {data.items.map((item) => (
                <li key={item.query}>
                  <button className="sr-row" type="button" onClick={() => onPick(item.query)}>
                    <span className="row between" style={{ gap: 8 }}>
                      <strong className="t-sm">{item.query}</strong>
                      <span className="t-xs muted">약 {item.count.toLocaleString('ko-KR')}번</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </section>
  );
}
