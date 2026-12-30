// SCR-026 구역별 잔여석(실시간 경로). 구역마다 남은 좌석과 판매 대상 좌석을 적고, 남은 비율을 색으로 보인다(d5 §6.9).
// 응답에 등급과 열 묶음이 없어 미리보기의 열 격자 대신 구역 하나를 칸 하나로 그린다. 색만으로 알리지 않게 숫자를 늘 함께 둔다.
import { cx } from '@/shared/lib/cx';
import { fmt, type SectionRemaining } from '../model/live';

function summaryOf(sections: readonly SectionRemaining[], total: number | null): string {
  if (sections.length === 0) return '구역별 잔여석 집계가 없습니다.';
  return `구역별 잔여석. ${sections.length}곳, 남은 좌석 합계 ${fmt(total ?? 0)}석(잠정).`;
}

const LEGEND = [
  { level: 'h1', text: '50% 이상' },
  { level: 'h2', text: '10% 이상 50% 미만' },
  { level: 'h3', text: '10% 미만(매진 포함)' },
] as const;

export function SectionGrid({ sections, total }: { sections: readonly SectionRemaining[]; total: number | null }) {
  const hasColors = sections.some((s) => s.level !== null);
  return (
    <div className="col gap-3">
      <div className="heat grid-cols-2 md:grid-cols-3 xl:grid-cols-2" role="img" aria-label={summaryOf(sections, total)}>
        {sections.map((s) => (
          <span key={s.id} className={cx('col gap-0.5 px-2.5 py-2', s.level)}>
            <span className="t-sm fw-b">{s.name}</span>
            <span className="t-sm num">
              {fmt(s.remaining)}석{s.total === null ? '' : ` / ${fmt(s.total)}석`}
            </span>
          </span>
        ))}
      </div>
      {hasColors ? (
        <div className="row flex-wrap gap-2">
          <span className="t-xs muted">남은 비율</span>
          <div className="heat grid-cols-[repeat(3,auto)]">
            {LEGEND.map((x) => (
              <span key={x.level} className={cx(x.level, 'px-2.5 text-center')}>
                {x.text}
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** '표로 보기': 구역별 남은 좌석과 판매 대상 좌석 */
export function SectionTable({ sections }: { sections: readonly SectionRemaining[] }) {
  return (
    <div className="table-wrap table-scroll" role="region" aria-label="구역별 잔여석 표" tabIndex={0}>
      <table className="table dense">
        <caption className="sr-only">구역별 남은 좌석 수와 판매 대상 좌석 수(잠정)</caption>
        <thead>
          <tr>
            <th scope="col">구역</th>
            <th scope="col" className="r">
              잔여
            </th>
            <th scope="col" className="r">
              판매 대상
            </th>
          </tr>
        </thead>
        <tbody>
          {sections.map((s) => (
            <tr key={s.id}>
              <th scope="row" style={{ background: 'transparent', color: 'var(--text)', fontWeight: 500 }}>
                {s.name}
              </th>
              <td className="r">{fmt(s.remaining)}석</td>
              <td className="r">{s.total === null ? '—' : `${fmt(s.total)}석`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
