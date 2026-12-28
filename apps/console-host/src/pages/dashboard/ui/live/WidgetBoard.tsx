// T=0·판매 중 탭의 위젯 격자. 무엇을 어떤 차례로 그리는지는 model/live-widgets.ts가 정한다.
import type { CSSProperties } from 'react';
import { useLayout, useIsXl } from '@/shared/lib/layout';
import { widgetsOf, type WidgetTab } from '../../model/live-widgets';
import type { RtSalesValue } from '../../model/rt-sales-value';
import { rtSalesViewOf } from '../../model/rt-sales-value';
import { useWidgetFold } from '../../model/widget-fold';
import { RemoteWidget } from '../RemoteWidget';
import { isUnavailable } from './frame';
import { HostWidget } from './HostWidget';
import { PendingWidgets } from './PendingWidgets';
import { useWidgetResult } from './use-widget-result';

/** 탭 머리의 실시간 표 신선도(d5 §7.2 '실시간 표 2.4초 전', ADR-0071). 심장 박동으로 재므로 판매가 없어도 간다 */
function RtTableFreshness({ eventId }: { eventId: string }) {
  const { value } = useWidgetResult<RtSalesValue>('rt-sales.summary', eventId);
  if (!value || isUnavailable(value)) return <span className="slo slo-stale">실시간 표 받지 못함</span>;
  const { freshness } = rtSalesViewOf(value);
  return <span className={freshness.late ? 'slo slo-burning' : 'slo slo-ok'}>실시간 표 {freshness.text}</span>;
}

/** 접은 위젯이 있으면 한꺼번에 편다. 휴대폰은 처음부터 접힌 목록이라 '접은 위젯'이라고 부르지 않는다 */
function UnfoldAll({ names }: { names: readonly string[] }) {
  const isPhone = useLayout() === 'phone';
  const { isFolded, setFolded } = useWidgetFold();
  const folded = names.filter(isFolded);
  if (folded.length === 0) return null;
  return (
    <span className="row wrap" style={{ gap: 8 }}>
      <span className="t-xs muted">{isPhone ? '위젯을 누르면 펼쳐집니다' : `접은 위젯 ${folded.length}개 · 이 브라우저에만 남습니다`}</span>
      <button className="btn btn-ghost btn-sm" type="button" onClick={() => folded.forEach((name) => setFolded(name, false))}>
        모두 펼치기
      </button>
    </span>
  );
}

const WIDE: CSSProperties = { gridColumn: 'span 2' };

export function WidgetBoard({ tab, eventId }: { tab: WidgetTab; eventId: string }) {
  const layout = useLayout();
  const isXl = useIsXl();
  const { shown, pending } = widgetsOf(tab);
  const columns = layout === 'phone' ? 1 : layout === 'tablet' ? 2 : isXl ? 4 : 3;
  return (
    <>
      <div className="row between wrap" style={{ gap: 12 }}>
        <RtTableFreshness eventId={eventId} />
        <UnfoldAll names={shown.map((w) => w.name)} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${columns},minmax(0,1fr))`, gap: 12, alignItems: 'stretch', gridAutoFlow: 'dense' }}>
        {shown.map((widget) => {
          const style = widget.isWide && columns > 1 ? WIDE : undefined;
          return widget.view === 'remote' ? (
            <RemoteWidget key={widget.name} remote={widget.team} name={widget.name} title={widget.title} style={style} />
          ) : (
            <HostWidget key={widget.name} widget={widget} eventId={eventId} style={style} />
          );
        })}
      </div>
      <PendingWidgets items={pending} />
    </>
  );
}
