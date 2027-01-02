'use client';
// 일자별 굿즈 주문(SCR-023 '일자별 주문 차트', CMP-033). 그래프와 표로 본다.
import type { MerchOrderStats } from '@/shared/api/partner-live';
import { kstDayText } from '@/shared/lib/kst';
import { ChartOrTable } from '../ChartOrTable';

type Day = MerchOrderStats['daily'][number];

const count = (n: number): string => `${n.toLocaleString('ko-KR')}건`;
const WIDTH = 640;
const HEIGHT = 200;
const [LEFT, RIGHT, TOP, BASE] = [36, 632, 24, 164];
/** 막대 사이를 비워 두는 몫 */
const GAP = 0.25;

/** 가로축에 날짜를 적을 자리. 많으면 처음·가운데·끝만 적는다 */
const labelledDays = (n: number): number[] => (n <= 7 ? [...Array(n).keys()] : [0, Math.floor((n - 1) / 2), n - 1]);

function Bars({ days }: { days: readonly Day[] }) {
  const busiest = days.reduce((a, b) => (b.orderCount > a.orderCount ? b : a));
  const slot = (RIGHT - LEFT) / days.length;
  const top = Math.max(1, busiest.orderCount);
  const centerOf = (i: number) => LEFT + slot * (i + 0.5);
  const summary = `일자별 주문 그래프. 날짜 ${days.length}개 가운데 ${kstDayText(busiest.date)}에 ${count(busiest.orderCount)}으로 가장 많았습니다.`;
  return (
    <svg className="chart" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={summary}>
      <line className="grid" x1={LEFT} y1={TOP} x2={RIGHT} y2={TOP} />
      <line className="grid" x1={LEFT} y1={BASE} x2={RIGHT} y2={BASE} />
      <text className="axis" x={LEFT - 6} y={TOP + 4} textAnchor="end">
        {top.toLocaleString('ko-KR')}
      </text>
      <text className="axis" x={LEFT - 6} y={BASE + 4} textAnchor="end">
        0
      </text>
      {days.map((d, i) => {
        const height = ((BASE - TOP) * d.orderCount) / top;
        return <rect key={d.date} x={LEFT + slot * (i + GAP / 2)} y={BASE - height} width={slot * (1 - GAP)} height={height} style={{ fill: 'var(--link)' }} />;
      })}
      {labelledDays(days.length).map((i) => (
        <text key={i} className="axis" x={centerOf(i)} y={BASE + 22} textAnchor="middle">
          {kstDayText(days[i]!.date)}
        </text>
      ))}
    </svg>
  );
}

function DayTable({ days }: { days: readonly Day[] }) {
  return (
    <div className="table-wrap">
      <table className="table dense">
        <caption className="sr-only">일자별 주문 건수</caption>
        <thead>
          <tr>
            <th scope="col">날짜</th>
            <th scope="col" className="r">
              주문
            </th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.date}>
              <th scope="row" className="fw-m" style={{ background: 'transparent', fontSize: 13, color: 'var(--text)' }}>
                {d.date}
              </th>
              <td className="r">{count(d.orderCount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DailyOrders({ days }: { days: readonly Day[] }) {
  if (days.length === 0) return null;
  // 서버가 주는 차례와 상관없이 지난 날부터 그린다
  const inOrder = [...days].sort((a, b) => a.date.localeCompare(b.date));
  return <ChartOrTable titleId="h-o-d" title="일자별 주문" sub="날짜는 한국 시각입니다" chart={<Bars days={inOrder} />} table={<DayTable days={days} />} />;
}
