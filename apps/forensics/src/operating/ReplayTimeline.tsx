// F-04-17 타임라인(CMP-039 scrub). 정본: docs/features/forensic-replay.md §2.1·§2.3, d5 §7.17.
// 재생·일시정지·배속·구간 고르기를 키보드와 숫자 입력으로도 할 수 있게 한다.
// F-04-17 2차(정본 §2.3): 끌면 구간, 누르기만 하면(가로 움직임 4px 안쪽) 재생 위치다. 둘 다 초 단위로 맞춰 숫자 입력과 같은 값을 낸다.
// 막대는 자기 구간으로 거르지 않고(정본 §2.1 '연결의 뜻') 고른 구간은 막대 위 띠로 보인다(글은 aria-valuetext가 알린다).
import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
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
  // 누른 자리(화면 x와 테두리 상자 기준 비율). 뗄 때 누르기인지 끌기인지 가른다
  const pressed = useRef<{ clientX: number; ratio: number } | null>(null);
  const aria = timelineAria(playback, bounds);
  const percentOf = (ms: number): number => (aria.max === aria.min ? 0 : ((ms - aria.min) / (aria.max - aria.min)) * 100);
  const percent = percentOf(aria.now);
  const maxBar = Math.max(
    1,
    ...buckets.map((bucket) => bucket.queueEnter + bucket.holdTry + bucket.conflict + bucket.sale),
  );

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
          {/* 막대 사이 틈을 두지 않는다. 틈(1px × 막대 수)이 상자보다 넓으면 막대가 상자 밖으로 밀려 시각과 자리가 어긋난다(휴대폰·긴 시간창) */}
          <div className="row" style={{ alignItems: 'flex-end', gap: 0, height: '100%', padding: '4px 2px' }} aria-hidden="true">
            {buckets.map((bucket) => {
              const total = bucket.queueEnter + bucket.holdTry + bucket.conflict + bucket.sale;
              return (
                <span
                  key={bucket.atMs}
                  style={{
                    flex: '1 1 0',
                    minWidth: 0,
                    height: `${Math.max(2, (total / maxBar) * 100)}%`,
                    background: bucket.conflict > 0 ? 'var(--danger)' : bucket.sale > 0 ? 'var(--text)' : 'var(--text-muted)',
                    opacity: total === 0 ? 0.15 : 0.85,
                  }}
                />
              );
            })}
          </div>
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
        <details>
          <summary className="t-sm" style={{ cursor: 'pointer' }}>
            표로 보기
          </summary>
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
        </details>
      </div>
    </section>
  );
}
