// 구역별 잔여석(관제 실시간 표 rt-sales.summary, F-04-1, docs/streaming.md §4.1·§4.5, control-tower §2 '판매 진행 중', C-T36·C-T37).
// 실시간 숫자는 잠정값이라 머리에 '잠정'을 달고, 5초 이상 늦으면 경고, 3분 넘게 늦으면 대체 표시, 거래 사건이 끊기면 '거래 사건 끊김'을 띄운다.
import { useState, type CSSProperties } from 'react';
import { rtSalesViewOf, type RtSalesValue, type SeatRow } from '../../model/rt-sales-value';
import { LiveFrame } from './frame';

interface SeatHeatProps {
  /** '구역'이나 '등급' */
  unit: string;
  rows: SeatRow[];
}

function SeatHeat({ unit, rows }: SeatHeatProps) {
  return (
    <>
      <div className="row between wrap" style={{ gap: 8 }}>
        <span className="t-xs muted">숫자는 남은 좌석 수입니다. 색이 진할수록 남은 비율이 낮습니다.</span>
        <div className="heat" aria-hidden="true" style={{ gridTemplateColumns: 'repeat(3,auto)' }}>
          <span className="h1">50% 이상</span>
          <span className="h2">10% 이상 50% 미만</span>
          <span className="h3">10% 미만(매진 포함)</span>
        </div>
      </div>
      <div className="heat" role="list" aria-label={`${unit}별 남은 좌석`} style={{ gridTemplateColumns: `repeat(${Math.max(1, Math.min(6, rows.length))},minmax(0,1fr))` }}>
        {rows.map((s) => (
          <span key={s.id} role="listitem" className={s.heat ?? undefined}>
            {s.name} {s.remaining}
          </span>
        ))}
      </div>
    </>
  );
}

type SeatTableProps = SeatHeatProps;
function SeatTable({ unit, rows }: SeatTableProps) {
  return (
    <div className="table-wrap">
      <table className="table">
        <caption className="sr-only">{unit}별 판매·남은 좌석</caption>
        <thead>
          <tr>
            <th scope="col">{unit}</th>
            <th scope="col">판매</th>
            <th scope="col">남음</th>
            <th scope="col">남은 비율</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.id}>
              <th scope="row">{s.name}</th>
              <td className="num">{s.sold}</td>
              <td className="num">{s.remaining}</td>
              <td className="num">{s.leftRatio}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface RtSalesWidgetProps {
  value: RtSalesValue;
  foldName: string;
  style?: CSSProperties | undefined;
}

export function RtSalesWidget({ value, foldName, style }: RtSalesWidgetProps) {
  const [isTable, setTable] = useState(false);
  const [isByTier, setByTier] = useState(false);
  const v = rtSalesViewOf(value);
  // 늦은 구역 값은 틀린 자리를 가리킨다. 대체 표시 동안에는 전체 숫자만 보인다
  const rows = v.degraded ? [] : isByTier ? v.tiers : v.sections;
  const hasRows = rows.length > 0;
  const unit = isByTier ? '등급' : '구역';
  return (
    <LiveFrame
      id="w-rt-sales"
      title="구역별 잔여석"
      widgetKey="rt-sales.summary"
      panel="rt-sales"
      eventId={value.eventId}
      style={style}
      badges={
        <>
          <span className="badge badge-outline">잠정</span>
          <span className={v.freshness.late ? 'badge badge-warning' : 'badge badge-outline'}>{v.freshness.text}</span>
          {v.tradeGap ? <span className="badge badge-warning">거래 사건 끊김</span> : null}
          {v.degraded ? <span className="badge badge-warning">대체 표시</span> : null}
        </>
      }
      status={
        v.degraded ? null : (
          <>
            <button className="btn btn-ghost btn-sm" type="button" aria-pressed={isByTier} onClick={() => setByTier((on) => !on)}>
              등급별로 보기
            </button>
            <button className="btn btn-ghost btn-sm" type="button" aria-pressed={isTable} onClick={() => setTable((on) => !on)}>
              <i className="ic ic-list" aria-hidden="true" />
              표로 보기
            </button>
          </>
        )
      }
      fold={{ name: foldName, keyValue: `남은 ${v.remaining}` }}
    >
      {v.degraded ? <p className="t-xs muted">실시간 표가 3분 넘게 늦어 전체 숫자만 보입니다. 구역과 등급별 값은 실시간 표가 돌아오면 다시 보입니다.</p> : null}
      {v.tradeGap ? <p className="t-xs muted">1분 넘게 판매 사건이 들어오지 않았습니다. 판매와 잔여가 실제보다 늦을 수 있습니다.</p> : null}
      <div className="row wrap" style={{ gap: 16 }}>
        {v.tiles.map((t) => (
          <div key={t.label} className="stat">
            <span className="stat-label">{t.label}</span>
            <span className="stat-value">{t.value}</span>
          </div>
        ))}
      </div>
      {v.remainingUnknown ? <p className="t-xs muted">이 회차의 판매 대상 좌석 수를 아직 받지 못해 잔여석을 셀 수 없습니다.</p> : null}
      {hasRows && isTable ? <SeatTable unit={unit} rows={rows} /> : null}
      {hasRows && !isTable ? <SeatHeat unit={unit} rows={rows} /> : null}
      {!hasRows && !v.degraded ? <p className="t-xs muted">아직 받은 {unit} 값이 없습니다.</p> : null}
    </LiveFrame>
  );
}
