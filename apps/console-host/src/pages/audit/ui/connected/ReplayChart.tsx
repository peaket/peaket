// 인시던트 리플레이의 시간축 그림. 경보는 걸려 있던 동안의 막대, 명령·체크포인트는 점, 지금 재생 위치는 모든 줄을 지나는 세로줄이다.
// 막대와 점은 마우스로 누르는 지름길이라 탭 차례에 넣지 않는다. 키보드로는 재생 위치 막대와 아래 사건 목록이 같은 일을 한다.
// 뜻은 색만으로 알리지 않는다: 경보 줄에는 SEV 글자가, 명령 점에는 종류마다 다른 모양과 범례가 있다.
import type { ReactNode } from 'react';
import { kstDateTime, kstExact } from '@/shared/lib/kst';
import { alertLanesOf, heldAt, type AlertLane, type AlertSpan, type ReplayEvent, type ReplayKind, type ReplayScene } from '../../model/replay';

const SEVERITY: Record<AlertSpan['severity'], { badge: string; bar: string }> = {
  SEV1: { badge: 'badge badge-danger', bar: 'is-sev1' },
  SEV2: { badge: 'badge badge-warning', bar: 'is-sev2' },
  SEV3: { badge: 'badge', bar: 'is-sev3' },
};
const COMMAND_MARKS: readonly { kind: ReplayKind; label: string }[] = [
  { kind: 'REQUEST', label: '접수' },
  { kind: 'DISPATCH', label: '전파 시작' },
  { kind: 'ACK', label: '적용·완료' },
  { kind: 'FAIL', label: '실패' },
  { kind: 'REVERT', label: '되돌림' },
  { kind: 'EXPIRE', label: '자동 만료' },
];
const COMMAND_KINDS = new Set(COMMAND_MARKS.map((m) => m.kind));

const TICKS = [0, 25, 50, 75, 100];
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const iso = (ms: number): string => new Date(ms).toISOString();

/** 눈금 글. 하루가 넘으면 날짜를, 10분이 안 되면 초까지 적는다 */
function tickText(ms: number, spanMs: number): string {
  if (spanMs >= DAY) return kstDateTime(iso(ms)).replace(' KST', '');
  const clock = kstExact(iso(ms)).split(' ')[1]!;
  return spanMs < 10 * MINUTE ? clock : clock.slice(0, 5);
}

interface TrackRowProps {
  label: ReactNode;
  nowLeft: string;
  children: ReactNode;
}

const TrackRow = ({ label, nowLeft, children }: TrackRowProps) => (
  <>
    <div className="replay-label t-xs">{label}</div>
    <div className="replay-track">
      {children}
      <span className="replay-now" style={{ left: nowLeft }} aria-hidden="true" />
    </div>
  </>
);

interface MarksProps {
  events: readonly { event: ReplayEvent; index: number }[];
  currentIndex: number;
  leftOf(ms: number): string;
  onSeek(ms: number): void;
}

const Marks = ({ events, currentIndex, leftOf, onSeek }: MarksProps) =>
  events.map(({ event, index }) => (
    <button
      key={index}
      type="button"
      tabIndex={-1}
      className="replay-point"
      style={{ left: leftOf(event.atMs) }}
      aria-current={index === currentIndex ? 'true' : undefined}
      aria-label={`${event.label}, ${kstExact(iso(event.atMs))}`}
      title={`${event.label} · ${kstExact(iso(event.atMs))}`}
      onClick={() => onSeek(event.atMs)}
    >
      <i className={`replay-mark is-${event.kind.toLowerCase()}`} aria-hidden="true" />
    </button>
  ));

function spanText({ severity, title, startedAtMs, toMs }: AlertSpan): string {
  return `${severity} ${title}, ${kstExact(iso(startedAtMs))}부터 ${toMs === null ? '아직 걸려 있음' : `${kstExact(iso(toMs))}까지`}`;
}

interface AlertBarProps {
  span: AlertSpan;
  isFiring: boolean;
  left: string;
  width: string;
  onSeek(ms: number): void;
}

const AlertBar = ({ span, isFiring, left, width, onSeek }: AlertBarProps) => (
  <button
    type="button"
    tabIndex={-1}
    className={`replay-bar ${SEVERITY[span.severity].bar}${isFiring ? ' is-on' : ''}${span.toMs === null ? ' is-open' : ''}`}
    style={{ left, width }}
    aria-label={spanText(span)}
    title={spanText(span)}
    onClick={() => onSeek(span.fromMs)}
  />
);

const LaneLabel = ({ lane }: { lane: AlertLane }) => (
  <>
    <span className={SEVERITY[lane.severity].badge}>{lane.severity}</span>
    <span className="replay-name" title={lane.title}>
      {lane.title}
    </span>
  </>
);

export interface ReplayChartProps {
  scene: ReplayScene;
  atMs: number;
  /** 마지막으로 지나간 사건. 아직 없으면 -1 */
  currentIndex: number;
  /** 재생 위치 막대가 읽어 주는 글 */
  positionText: string;
  onSeek(ms: number): void;
}

export function ReplayChart({ scene, atMs, currentIndex, positionText, onSeek }: ReplayChartProps) {
  const { events, alerts, startMs, endMs } = scene;
  const spanMs = endMs - startMs;
  const percentOf = (ms: number): number => (spanMs === 0 ? 0 : ((ms - startMs) / spanMs) * 100);
  const leftOf = (ms: number): string => `${percentOf(ms)}%`;
  const nowLeft = leftOf(atMs);
  const firing = new Set(heldAt(alerts, atMs));
  const indexed = events.map((event, index) => ({ event, index }));
  const commands = indexed.filter(({ event }) => COMMAND_KINDS.has(event.kind));
  const checkpoints = indexed.filter(({ event }) => event.kind === 'CHECKPOINT');
  const usedKinds = new Set(events.map((e) => e.kind));
  const marks = { currentIndex, leftOf, onSeek };

  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="replay-chart" role="group" aria-label="시간축 그림. 키보드로는 재생 위치 막대와 아래 사건 목록을 쓰세요">
        <div className="replay-label replay-axis" aria-hidden="true" />
        <div className="replay-track replay-axis" aria-hidden="true">
          {(spanMs === 0 ? [0] : TICKS).map((percent) => (
            <span key={percent} className="replay-tick t-xs muted" style={{ left: `${percent}%` }}>
              {tickText(startMs + (spanMs * percent) / 100, spanMs)}
            </span>
          ))}
        </div>
        {alertLanesOf(alerts).map((lane) => (
          <TrackRow key={lane.alertId} nowLeft={nowLeft} label={<LaneLabel lane={lane} />}>
            {lane.spans.map((span) => (
              <AlertBar key={span.fromMs} span={span} isFiring={firing.has(span)} left={leftOf(span.fromMs)} width={`${percentOf(span.toMs ?? endMs) - percentOf(span.fromMs)}%`} onSeek={onSeek} />
            ))}
          </TrackRow>
        ))}
        {commands.length > 0 ? (
          <TrackRow nowLeft={nowLeft} label="운영 명령">
            <Marks events={commands} {...marks} />
          </TrackRow>
        ) : null}
        {checkpoints.length > 0 ? (
          <TrackRow nowLeft={nowLeft} label="감사 체크포인트">
            <Marks events={checkpoints} {...marks} />
          </TrackRow>
        ) : null}
        <div className="replay-label replay-seek t-xs">재생 위치</div>
        <div className="replay-seek">
          <input className="audit-seek" type="range" min={startMs} max={endMs} step={1000} value={atMs} onChange={(e) => onSeek(Number(e.target.value))} aria-label="재생 위치" aria-valuetext={positionText} />
        </div>
      </div>
      <ul className="replay-legend t-xs muted" aria-label="그림 읽는 법">
        {alerts.length > 0 ? <li>막대: 경보가 걸려 있던 동안{alerts.some((a) => a.toMs === null) ? '(끝이 열린 막대는 아직 걸려 있음)' : ''}</li> : null}
        {COMMAND_MARKS.filter((m) => usedKinds.has(m.kind)).map((m) => (
          <li key={m.kind}>
            <i className={`replay-mark is-${m.kind.toLowerCase()}`} aria-hidden="true" /> 명령 {m.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
