// 탭 맨 위의 핵심 숫자 줄: 지금 값을 크게, 최근 15분 추세를 작게 보인다. 어떤 숫자인지는 model/kpi-tiles.ts가 정한다.
import { KPI_GROUPS, type KpiGroup, type KpiTile } from '../../model/kpi-tiles';
import type { WidgetTab } from '../../model/live-widgets';
import type { MetricRow, MetricTone } from '../../model/metric-values';
import type { LinePoints } from '../../model/widget-lines';
import { Sparkline } from './Sparkline';
import { useWidgetResult } from './use-widget-result';

const TONE: Record<MetricTone, { tile: string; slo: string; word: string }> = {
  ok: { tile: '', slo: 'slo slo-ok', word: '정상' },
  warn: { tile: ' is-burning', slo: 'slo slo-burning', word: '주의' },
  danger: { tile: ' is-breached', slo: 'slo slo-breached', word: '위험' },
};

interface TileProps {
  tile: KpiTile;
  /** 값을 아직 모르면 undefined */
  row: MetricRow | undefined;
  lines: LinePoints | null;
  emptyText: string;
}

function Tile({ tile: { label, line, scope }, row, lines, emptyText }: TileProps) {
  const tone = row?.tone ? TONE[row.tone] : null;
  const text = row?.text ?? null;
  const meta = scope ?? row?.note;
  return (
    <li className={`stat${tone?.tile ?? ''}`}>
      <span className="stat-label">{label}</span>
      {text === null ? <span className="slo slo-stale">{emptyText}</span> : <span className="stat-value">{text}</span>}
      {line && lines?.[line] ? <Sparkline values={lines[line].map((p) => p.y)} /> : null}
      {tone || meta ? (
        <span className="row wrap" style={{ gap: '2px 8px', marginTop: 'auto' }}>
          {tone ? <span className={tone.slo}>{tone.word}</span> : null}
          {meta ? <span className="stat-meta">{meta}</span> : null}
        </span>
      ) : null}
    </li>
  );
}

function Group({ group: { key, rowsOf, tiles }, eventId }: { group: KpiGroup; eventId: string }) {
  const { value, state, lines } = useWidgetResult<never>(key, eventId);
  const rows = state === 'value' && value ? rowsOf(value) : [];
  return tiles.map((tile) => <Tile key={tile.label} tile={tile} row={rows.find((r) => r.label === tile.label)} lines={lines} emptyText={state === 'loading' ? '읽는 중' : '받지 못함'} />);
}

export function KpiRow({ tab, eventId }: { tab: WidgetTab; eventId: string }) {
  return (
    <ul className="dash-kpis" aria-label="핵심 숫자">
      {KPI_GROUPS[tab].map((group) => (
        <Group key={group.key} group={group} eventId={eventId} />
      ))}
    </ul>
  );
}
