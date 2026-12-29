// 판매 중 탭의 퍼널: 입장부터 발권까지 다섯 단계의 최근 5분 건수, 앞 단계 대비 비율, 같은 규모 지난 회차의 기준선.
import type { CSSProperties } from 'react';
import { funnelRowsOf, type FunnelRow, type FunnelValue } from '../../model/funnel-value';
import { FreshnessBadge, isUnavailable, LiveFrame, NotReceived, type WidgetUnavailableValue } from './frame';

interface StageProps {
  row: FunnelRow;
}

function Stage({ row: { label, count, ratio, ratioText, baselineText, isDropped } }: StageProps) {
  const pct = ratio === null ? null : Math.min(100, Math.round(ratio * 100));
  return (
    <li className="col" style={{ gap: 4 }}>
      <div className="row between wrap t-xs" style={{ gap: 8 }}>
        <span className="fw-b">{label}</span>
        <span className="row wrap" style={{ gap: 8 }}>
          {count === null ? <NotReceived /> : <span className="num fw-b">{count}</span>}
          <span className="muted">{[ratioText, baselineText].filter(Boolean).join(' · ')}</span>
          {isDropped ? <span className="slo slo-breached">기준선의 절반 아래</span> : null}
        </span>
      </div>
      {pct === null ? null : (
        <div className="progress" role="progressbar" aria-label={`${label} 앞 단계 대비`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${pct}%` }} />
        </div>
      )}
    </li>
  );
}

export interface FunnelWidgetProps {
  value: (FunnelValue & { widgetKey: string; at: string; eventId: string | null }) | WidgetUnavailableValue;
  title: string;
  foldName: string;
  style?: CSSProperties | undefined;
}

export function FunnelWidget({ value, title, foldName, style }: FunnelWidgetProps) {
  const rows = isUnavailable(value) ? null : funnelRowsOf(value.stages);
  const last = rows?.at(-1);
  return (
    <LiveFrame
      id="w-live-funnel"
      title={title}
      widgetKey={value.widgetKey}
      panel="funnel"
      eventId={value.eventId}
      style={style}
      badges={<span className="badge badge-outline">잠정</span>}
      state={rows ? 'value' : 'fallback'}
      status={rows ? <FreshnessBadge at={value.at} /> : null}
      fold={{ name: foldName, keyValue: last ? `${last.label} ${last.count ?? '받지 못함'}` : '받지 못함' }}
    >
      {rows ? (
        <>
          <p className="t-xs muted">이 회차의 최근 5분입니다. 더 일찍 앞 단계를 지난 사람이 이 5분 안에 다음 단계로 오기도 해 비율이 100%를 넘을 수 있습니다.</p>
          <ul className="col" style={{ gap: 9 }}>
            {rows.map((row) => (
              <Stage key={row.stage} row={row} />
            ))}
          </ul>
        </>
      ) : (
        <p className="t-xs muted">
          <NotReceived /> 단계별 건수를 받지 못했습니다. 0건이라는 뜻이 아닙니다.
        </p>
      )}
    </LiveFrame>
  );
}
