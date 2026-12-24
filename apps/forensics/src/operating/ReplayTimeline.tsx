// F-04-17 타임라인(CMP-039 scrub). 정본: docs/features/forensic-replay.md §2.1·§2.3, d5 §7.17.
// 재생·일시정지·배속·구간 고르기를 키보드와 숫자 입력으로도 할 수 있게 한다.
// F-04-17 2차(정본 §2.3): 끌면 구간, 누르기만 하면(가로 움직임 4px 안쪽) 재생 위치다. 둘 다 초 단위로 맞춰 숫자 입력과 같은 값을 낸다.
// 재생 틱마다 바뀌는 것은 재생 위치뿐이라 막대와 표는 집계(buckets)가 바뀔 때만 다시 그리고, 표는 펼친 동안만 그린다(정본 §2.3, LCH-230).
// 막대는 자기 구간으로 거르지 않고(정본 §2.1 '연결의 뜻') 고른 구간은 막대 위 띠로 보인다(글은 aria-valuetext가 알린다).
import { memo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { TimelineBucket } from '../lib/replay/crossfilter.ts';
import { playheadFromRatio, rangeFromDrag } from '../lib/replay/linking.ts';
import { parseOffset, rangeFromInput, setSpeed, timelineAria, timelineKey, type PlaybackState, type Speed } from '../lib/replay/playback.ts';
import type { ReplayBounds } from '../lib/replay/session.ts';
import { timelineRows } from '../lib/replay/table.ts';
import { ReplayTable } from './ReplayTable';

/** 이 거리(px) 안쪽에서 떼면 끌기가 아니라 누르기다(정본 §2.3) */
const PRESS_SLOP_PX = 4;

const SPEEDS: readonly { label: string; value: Speed }[] = [
  { label: '×1', value: 1 },
  { label: '×10', value: 10 },
  { label: '×60', value: 60 },
];

const BAR_LOOKS = {
  empty: { fill: 'var(--text-muted)', opacity: 0.15 },
  queue: { fill: 'var(--text-muted)', opacity: 0.85 },
  sale: { fill: 'var(--text)', opacity: 0.85 },
  conflict: { fill: 'var(--danger)', opacity: 0.85 },
} as const;

/** 색이 같은 막대를 한 경로로 모은다. 막대 하나는 가로 1, 높이 0~100인 칸이고 'M'으로 시작한다 */
function barPaths(buckets: readonly TimelineBucket[]): Record<keyof typeof BAR_LOOKS, string> {
  const totals = buckets.map((bucket) => bucket.queueEnter + bucket.holdTry + bucket.conflict + bucket.sale);
  const maxBar = totals.reduce((max, total) => Math.max(max, total), 1);
  const paths = { empty: '', queue: '', sale: '', conflict: '' };
  buckets.forEach((bucket, at) => {
    const height = Math.round(Math.max(2, (totals[at] / maxBar) * 100) * 10) / 10;
    const look = totals[at] === 0 ? 'empty' : bucket.conflict > 0 ? 'conflict' : bucket.sale > 0 ? 'sale' : 'queue';
    paths[look] += `M${at} 100v-${height}h1v${height}z`;
  });
  return paths;
}

/** 초당 막대(시간창 40분이면 2,400개). 막대마다 요소를 두면 조건을 바꿀 때 스타일·배치 계산만 수십 ms라 색마다 경로 하나로 그린다(FX-T5) */
const TimelineBars = memo(function TimelineBars({ buckets }: { buckets: readonly TimelineBucket[] }) {
  const paths = barPaths(buckets);
  return (
    <div style={{ height: '100%', padding: '4px 2px' }} aria-hidden="true">
      <svg viewBox={`0 0 ${Math.max(1, buckets.length)} 100`} preserveAspectRatio="none" style={{ display: 'block', width: '100%', height: '100%' }}>
        {(Object.keys(BAR_LOOKS) as (keyof typeof BAR_LOOKS)[]).map((look) => (
          <path key={look} d={paths[look]} fill={BAR_LOOKS[look].fill} opacity={BAR_LOOKS[look].opacity} />
        ))}
      </svg>
    </div>
  );
});

/** 막대와 같은 집계의 표(초마다 한 행). 닫힌 details 안에 두면 WebKit이 크기를 묻는 요소마다 표 전체를 다시 배치해 행 수의 제곱으로 느려진다 */
const TimelineTable = memo(function TimelineTable({ buckets }: { buckets: readonly TimelineBucket[] }) {
  return (
    <ReplayTable
      caption="초당 대기열 진입·홀드 시도·경합·판매"
      columns={[
        { key: 'second', label: '시각', value: (row: { second: string }) => row.second },
        { key: 'queueEnter', label: '대기열 진입', value: (row: { queueEnter: number }) => row.queueEnter },
        { key: 'holdTry', label: '홀드 시도', value: (row: { holdTry: number }) => row.holdTry },
        { key: 'conflict', label: '경합', value: (row: { conflict: number }) => row.conflict },
        { key: 'sale', label: '판매', value: (row: { sale: number }) => row.sale },
      ]}
      rows={timelineRows(buckets)}
    />
  );
});

export function ReplayTimeline({
  playback,
  bounds,
  buckets,
  onChange,
}: {
  playback: PlaybackState;
  bounds: ReplayBounds;
  buckets: readonly TimelineBucket[];
  onChange: (next: PlaybackState) => void;
}) {
  const [fromText, setFromText] = useState('');
  const [toText, setToText] = useState('');
  const [tableOpen, setTableOpen] = useState(false);
  // 누른 자리(화면 x와 테두리 상자 기준 비율). 뗄 때 누르기인지 끌기인지 가른다
  const pressed = useRef<{ clientX: number; ratio: number } | null>(null);
  const aria = timelineAria(playback, bounds);
  const percentOf = (ms: number): number => (aria.max === aria.min ? 0 : ((ms - aria.min) / (aria.max - aria.min)) * 100);
  const percent = percentOf(aria.now);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const next = timelineKey(playback, { key: event.key, shiftKey: event.shiftKey }, bounds);
    if (next !== playback) {
      event.preventDefault();
      onChange(next);
    }
  };

  const ratioAt = (element: HTMLElement, clientX: number): number => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    // 상자 밖으로 끌어도 뗀 자리를 받게 포인터를 잡는다(시간창 끝에서 자른다)
    event.currentTarget.setPointerCapture(event.pointerId);
    pressed.current = { clientX: event.clientX, ratio: ratioAt(event.currentTarget, event.clientX) };
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const start = pressed.current;
    pressed.current = null;
    if (start === null) return;
    const isPress = Math.abs(event.clientX - start.clientX) <= PRESS_SLOP_PX;
    if (isPress) {
      // 재생 위치만 옮긴다. 재생·일시정지와 구간은 그대로다
      onChange({ ...playback, playheadMs: playheadFromRatio(start.ratio, bounds) });
      return;
    }
    const range = rangeFromDrag(start.ratio, ratioAt(event.currentTarget, event.clientX), bounds);
    // 두 끝이 같은 초면 구간을 만들지 않고 앞 상태를 둔다
    if (range !== null) onChange({ ...playback, range, anchorMs: null });
  };

  const applyRange = (): void => {
    if (parseOffset(fromText) === undefined || parseOffset(toText) === undefined) return;
    const range = rangeFromInput(fromText, toText, bounds);
    if (range !== undefined) onChange({ ...playback, range, anchorMs: null });
  };

  return (
    <section className="widget" aria-labelledby="fx-tl-h">
      <div className="widget-head wrap">
        <h2 className="t-sm fw-b" id="fx-tl-h">
          타임라인
        </h2>
        <div className="row" style={{ gap: 6 }}>
          <button
            className="btn btn-outline btn-sm"
            type="button"
            onClick={() => onChange({ ...playback, playing: !playback.playing })}
            aria-pressed={playback.playing}
          >
            {playback.playing ? '일시정지' : '재생'}
          </button>
          {SPEEDS.map((speed) => (
            <button
              key={speed.value}
              className={playback.speed === speed.value ? 'chip chip-sm is-active' : 'chip chip-sm'}
              type="button"
              aria-pressed={playback.speed === speed.value}
              onClick={() => onChange(setSpeed(playback, speed.value))}
            >
              {speed.label}
            </button>
          ))}
        </div>
      </div>
      <div className="widget-body col" style={{ gap: 10 }}>
        <div
          role="slider"
          tabIndex={0}
          aria-label="재생 위치"
          aria-valuemin={aria.min}
          aria-valuemax={aria.max}
          aria-valuenow={aria.now}
          aria-valuetext={aria.text}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            pressed.current = null;
          }}
          style={{
            position: 'relative',
            height: 34,
            border: '1px solid var(--border)',
            borderRadius: 6,
            cursor: 'pointer',
            overflow: 'hidden',
            touchAction: 'none',
            userSelect: 'none',
          }}
        >
          <TimelineBars buckets={buckets} />
          {playback.range !== null ? (
            <span
              aria-hidden="true"
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: `${percentOf(playback.range.fromMs)}%`,
                width: `${percentOf(playback.range.toMs) - percentOf(playback.range.fromMs)}%`,
                background: 'rgba(122,167,255,0.22)',
                borderLeft: '1px solid rgba(122,167,255,0.8)',
                borderRight: '1px solid rgba(122,167,255,0.8)',
                pointerEvents: 'none',
              }}
            />
          ) : null}
          <span
            aria-hidden="true"
            style={{ position: 'absolute', top: 0, bottom: 0, left: `${percent}%`, width: 2, background: 'var(--brand, #7aa7ff)', pointerEvents: 'none' }}
          />
        </div>
        <div className="row wrap between" style={{ gap: 8 }}>
          <span className="mono t-sm">{aria.text}</span>
          <div className="row wrap" style={{ gap: 6 }}>
            <label className="row t-xs muted" style={{ gap: 4 }}>
              시작
              <input className="input input-sm mono" value={fromText} onChange={(event) => setFromText(event.target.value)} placeholder="T+00:00" style={{ width: 84 }} />
            </label>
            <label className="row t-xs muted" style={{ gap: 4 }}>
              끝
              <input className="input input-sm mono" value={toText} onChange={(event) => setToText(event.target.value)} placeholder="T+01:00" style={{ width: 84 }} />
            </label>
            <button className="btn btn-ghost btn-sm" type="button" onClick={applyRange}>
              구간 적용
            </button>
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => onChange({ ...playback, range: null, anchorMs: null })}>
              고르기 지우기
            </button>
          </div>
        </div>
        <details onToggle={(event) => setTableOpen(event.currentTarget.open)}>
          <summary className="t-sm" style={{ cursor: 'pointer' }}>
            표로 보기
          </summary>
          {tableOpen ? <TimelineTable buckets={buckets} /> : null}
        </details>
      </div>
    </section>
  );
}
