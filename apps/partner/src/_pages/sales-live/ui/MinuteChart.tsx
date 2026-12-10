// 분당 판매 그래프(CMP-033 TimeSeriesChart 자리)와 '표로 보기'. 목업·실시간이 같은 부품을 값만 바꿔 쓴다.
// 세로축은 그릴 점의 최댓값에서 40의 배수로 잡아 4칸 눈금이 정수가 되게 한다(보드 SCR-026은 0~120).
// 보드마다 viewBox가 달라(휴대폰 320 · 태블릿 640 · 데스크톱 920 · xl 반쪽 520) 크기별로 하나씩 두고 중단점으로 바꾼다.
import { cx } from '@/shared/lib/cx';
import { fmt, type MinutePoint } from '../model/live';

interface Layout {
  w: number;
  x0: number;
  x1: number;
  /** 세로축 눈금 글자의 오른쪽 끝 */
  yLabelX: number;
  className: string;
}

const LAYOUTS: readonly Layout[] = [
  { w: 320, x0: 32, x1: 308, yLabelX: 26, className: 'md:hidden' },
  { w: 640, x0: 40, x1: 624, yLabelX: 32, className: 'hidden md:block lg:hidden' },
  { w: 920, x0: 44, x1: 900, yLabelX: 36, className: 'hidden lg:block xl:hidden' },
  { w: 520, x0: 40, x1: 506, yLabelX: 32, className: 'hidden xl:block' },
];

const Y_TOP = 12;
const Y_BASE = 164;
const r1 = (n: number) => Math.round(n * 10) / 10;

/** 최댓값을 40의 배수로 올린 세로축 끝(최소 40) */
function yMaxOf(points: readonly MinutePoint[]): number {
  const max = points.reduce((a, p) => (p.sold > a ? p.sold : a), 0);
  return Math.max(40, Math.ceil(max / 40) * 40);
}

/** 가로축에 적을 점 고르기(최대 5개, 양끝 포함) */
function xIndexesOf(n: number): number[] {
  if (n <= 1) return [0];
  const count = Math.min(5, n);
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(Math.round((i * (n - 1)) / (count - 1)));
  return [...new Set(out)];
}

function statsOf(points: readonly MinutePoint[]): { peak: MinutePoint; peakIdx: number; average: number; last: MinutePoint } {
  let peak = points[0]!;
  let peakIdx = 0;
  let sum = 0;
  points.forEach((p, i) => {
    sum += p.sold;
    if (p.sold > peak.sold) {
      peak = p;
      peakIdx = i;
    }
  });
  return { peak, peakIdx, average: sum / points.length, last: points[points.length - 1]! };
}

function Chart({ l, points, summary }: { l: Layout; points: readonly MinutePoint[]; summary: string }) {
  const yMax = yMaxOf(points);
  const ticks = [yMax, (yMax * 3) / 4, yMax / 2, yMax / 4, 0];
  const yOf = (v: number) => r1(Y_BASE - (v * (Y_BASE - Y_TOP)) / yMax);
  const step = points.length > 1 ? (l.x1 - l.x0) / (points.length - 1) : 0;
  const xOf = (i: number) => r1(l.x0 + i * step);
  const pts = points.map((m, i) => `${xOf(i)},${yOf(m.sold)}`).join(' ');
  const { peak, peakIdx, average, last } = statsOf(points);
  const avgY = yOf(average);
  const lastY = yOf(last.sold);
  const peakRight = peakIdx > (points.length - 1) * 0.7;
  return (
    <svg className={cx('chart', l.className)} viewBox={`0 0 ${l.w} 200`} role="img" aria-label={summary}>
      {ticks.map((t) => (
        <line key={`g${t}`} className="grid" x1={l.x0} y1={yOf(t)} x2={l.x1} y2={yOf(t)} />
      ))}
      {ticks.map((t) => (
        <text key={`t${t}`} className="axis" x={l.yLabelX} y={yOf(t) + 4} textAnchor="end">
          {Math.round(t)}
        </text>
      ))}
      <polygon className="area" points={`${pts} ${l.x1},${Y_BASE} ${l.x0},${Y_BASE}`} />
      <line className="line-base" x1={l.x0} y1={avgY} x2={l.x1} y2={avgY} />
      <polyline className="line" points={pts} />
      <circle cx={l.x1} cy={lastY} r={4} style={{ fill: 'var(--link)', stroke: 'var(--surface)', strokeWidth: 2 }} />
      <text className="axis" x={peakRight ? Math.round(xOf(peakIdx) - 7.5) : Math.round(xOf(peakIdx) + 7.5)} y={25} textAnchor={peakRight ? 'end' : undefined} style={{ fill: 'var(--text)' }}>
        최고 {fmt(peak.sold)}석({peak.at})
      </text>
      <text className="axis" x={l.x1} y={110} textAnchor="end">
        평균 분당 {Math.round(average)}석
      </text>
      <text className="axis" x={l.x1 - 8} y={150} textAnchor="end" style={{ fill: 'var(--text)' }}>
        {last.sold}석
      </text>
      {xIndexesOf(points.length).map((i) => (
        <text key={`x${i}`} className="axis" x={xOf(i)} y={186} textAnchor="middle">
          {points[i]?.at}
        </text>
      ))}
    </svg>
  );
}

export function MinuteChart({ points, summary }: { points: readonly MinutePoint[]; summary: string }) {
  if (points.length === 0) return null;
  return (
    <>
      {LAYOUTS.map((l) => (
        <Chart key={l.w} l={l} points={points} summary={summary} />
      ))}
    </>
  );
}

/** 표의 행 머리(th scope=row)를 키트 머리 칸 모양이 아니라 본문 칸 글자로 */
export const ROW_HEAD = { background: 'transparent', color: 'var(--text)', fontSize: 13, lineHeight: '18px', fontWeight: 500 } as const;

/** '표로 보기': 시각마다 판매 매수 */
export function MinuteTable({ points, roundLabel }: { points: readonly MinutePoint[]; roundLabel: string }) {
  return (
    <div className="table-wrap table-scroll" role="region" aria-label="분당 판매 표" tabIndex={0} style={{ maxHeight: 320, overflowY: 'auto' }}>
      <table className="table dense">
        <caption className="sr-only">{roundLabel} 분당 판매 매수(잠정). 오픈부터 1분 단위</caption>
        <thead>
          <tr>
            <th scope="col">시각(KST)</th>
            <th scope="col" className="r">
              판매 매수
            </th>
          </tr>
        </thead>
        <tbody>
          {points.map((m) => (
            <tr key={m.at}>
              <th scope="row" className="num" style={ROW_HEAD}>
                {m.at}
              </th>
              <td className="r">{fmt(m.sold)}석</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
