// SCR-026 구역별 잔여석(실시간 경로). 응답의 sections에는 구역 이름과 남은 좌석만 있어
// 등급·열 묶음·판매 대상 좌석 수를 지어내지 않는다. 그래서 미리보기의 격자 대신 구역 카드·표로 보인다.
import { fmt, type SectionRemaining } from '../model/live';

function summaryOf(sections: readonly SectionRemaining[], total: number | null): string {
  if (sections.length === 0) return '구역별 잔여석 집계가 없습니다.';
  return `구역별 잔여석. ${sections.length}곳, 남은 좌석 합계 ${fmt(total ?? 0)}석(잠정).`;
}

export function SectionGrid({ sections, total }: { sections: readonly SectionRemaining[]; total: number | null }) {
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-2" role="img" aria-label={summaryOf(sections, total)}>
      {sections.map((s) => (
        <div key={s.id} className="stat" style={{ gap: 2 }}>
          <span className="stat-label">{s.id}</span>
          <span className="stat-value">
            {fmt(s.remaining)}
            <span className="t-sm">석</span>
          </span>
        </div>
      ))}
    </div>
  );
}

/** '표로 보기': 구역별 남은 좌석 수 */
export function SectionTable({ sections }: { sections: readonly SectionRemaining[] }) {
  return (
    <div className="table-wrap table-scroll" role="region" aria-label="구역별 잔여석 표" tabIndex={0}>
      <table className="table dense">
        <caption className="sr-only">구역별 남은 좌석 수(잠정). 판매 대상 좌석 수는 응답에 없어 보이지 않습니다.</caption>
        <thead>
          <tr>
            <th scope="col">구역</th>
            <th scope="col" className="r">
              잔여
            </th>
          </tr>
        </thead>
        <tbody>
          {sections.map((s) => (
            <tr key={s.id}>
              <th scope="row" style={{ background: 'transparent', color: 'var(--text)', fontWeight: 500 }}>
                {s.id}
              </th>
              <td className="r">{fmt(s.remaining)}석</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
