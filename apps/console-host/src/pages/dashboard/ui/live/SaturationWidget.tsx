// 포화도 요약(F-03-3 OPS-380, 위젯 키 ops-saturation.summary, C-T30 ①, d5 §7.2 '포화도 요약(CPU·Redis 메모리·Kafka lag·이벤트 루프, <정상>|<주의>|<위험>)').
// 상태는 색만이 아니라 글자로 보인다(WCAG 1.4.1). 값이 없는 칸은 '받지 못함'이고 요약을 정상으로 만들지 않는다(서버가 정한 level을 그대로 그린다).
import type { TimeRange } from '@/shared/lib/links';
import { Meter } from './Meter';
import { fmt, FreshnessBadge, isUnavailable, LiveFrame, NotReceived } from './frame';

export type SaturationLevel = 'ok' | 'warn' | 'danger' | 'unknown';
export interface SaturationField {
  value: number | null;
  level: SaturationLevel;
}
export interface SaturationValue {
  widgetKey: 'ops-saturation.summary';
  source: string;
  at: string;
  eventId: string | null;
  level: SaturationLevel;
  cpu: SaturationField;
  redisMemory: SaturationField;
  kafkaLag: SaturationField;
  eventLoop: SaturationField;
}

const LEVEL_TEXT: Record<SaturationLevel, string> = { ok: '정상', warn: '주의', danger: '위험', unknown: '받지 못함' };
const LEVEL_CLASS: Record<SaturationLevel, string> = { ok: 'slo slo-ok', warn: 'slo slo-burning', danger: 'slo slo-breached', unknown: 'slo slo-stale' };

export function LevelBadge({ level }: { level: SaturationLevel }) {
  return <span className={LEVEL_CLASS[level] ?? 'slo slo-stale'}>{LEVEL_TEXT[level] ?? '받지 못함'}</span>;
}

/** full은 막대가 가득 차는 값, warn은 '주의'가 시작되는 값이다(ops-svc SATURATION_THRESHOLDS. live-widgets.test.mjs가 견준다) */
export const ROWS: readonly { key: 'cpu' | 'redisMemory' | 'kafkaLag' | 'eventLoop'; label: string; show: (v: number) => string; warn: number; full: number }[] = [
  { key: 'cpu', label: '예매 경로 CPU', show: (v) => `${fmt(v * 100)}%`, warn: 0.7, full: 1 },
  { key: 'redisMemory', label: 'Redis 메모리', show: (v) => `${fmt(v * 100)}%`, warn: 0.75, full: 1 },
  { key: 'kafkaLag', label: '메시지 밀림(Kafka)', show: (v) => `${fmt(v)}건`, warn: 1_000, full: 10_000 },
  { key: 'eventLoop', label: '이벤트 루프 지연 p99', show: (v) => `${fmt(v * 1000, 1)}ms`, warn: 0.1, full: 0.5 },
];

export interface SaturationWidgetProps {
  value: SaturationValue | { error: 'source-unavailable'; eventId: string | null };
  range?: TimeRange;
  id?: string;
  foldName?: string;
}

export function SaturationWidget({ value, range, id = 'w-live-sat', foldName }: SaturationWidgetProps) {
  const v = !isUnavailable(value) && 'cpu' in value ? value : null;
  const level = v ? <LevelBadge level={v.level} /> : <NotReceived />;
  return (
    <LiveFrame
      id={id}
      title="포화도 요약"
      widgetKey="ops-saturation.summary"
      panel="saturation"
      eventId={value.eventId}
      range={range}
      state={v ? 'value' : 'fallback'}
      status={
        <>
          {v ? <FreshnessBadge at={v.at} /> : null}
          {level}
        </>
      }
      fold={foldName ? { name: foldName, keyValue: level } : undefined}
    >
      {v ? (
        <ul className="col t-xs" style={{ gap: 10 }}>
          {ROWS.map((r) => {
            const f = v[r.key];
            return (
              <li key={r.key} className="col" style={{ gap: 4 }}>
                <div className="row between" style={{ gap: 8 }}>
                  <span className={f.level === 'warn' || f.level === 'danger' ? 'fw-b' : undefined}>{r.label}</span>
                  <span className="row" style={{ gap: 8 }}>
                    <span className="num">{f.value === null ? '—' : r.show(f.value)}</span>
                    <LevelBadge level={f.value === null ? 'unknown' : f.level} />
                  </span>
                </div>
                {f.value === null || f.level === 'unknown' ? null : <Meter label={r.label} ratio={f.value / r.full} limit={r.warn / r.full} tone={f.level} />}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="t-xs muted">포화도 지표를 받지 못했습니다.</p>
      )}
    </LiveFrame>
  );
}
