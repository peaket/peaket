// 인시던트 리플레이 플레이어(SCR-031, d5 §7.4): 명령 원장·체크포인트 사건을 시간축에 놓고 재생한다.
// 휴대폰 배치에는 그리지 않는다(d5 §3.9). 사건 글은 텍스트 노드로만 그린다.
import { countText } from '@/shared/lib/count';
import { kstExact } from '@/shared/lib/kst';
import { replayAt, replayKeyToggles, type ReplayEvent } from '../../model/audit';
import { REPLAY_SPEEDS } from '../../model/use-replay';

function elapsedLabel(fromMs: number, atMs: number): string {
  const s = Math.max(0, Math.floor((atMs - fromMs) / 1000));
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}
const exact = (ms: number): string => kstExact(new Date(ms).toISOString());

export interface ReplayPlayerProps {
  timeline: readonly ReplayEvent[];
  /** 거짓이면 사건을 아직 받지 못했다('0개'가 아니다) */
  known?: boolean;
  layout: 'phone' | 'tablet' | 'desktop';
  positionMs: number;
  playing: boolean;
  speed: number;
  onToggle: () => void;
  onSeek: (ms: number) => void;
  onSpeed: (speed: number) => void;
}

export function ReplayPlayer({ timeline, known = true, layout, positionMs, playing, speed, onToggle, onSeek, onSpeed }: ReplayPlayerProps) {
  if (layout === 'phone') return null;
  const first = timeline[0]?.atMs ?? positionMs;
  const last = timeline[timeline.length - 1]?.atMs ?? positionMs;
  // 처음 열 때 위치가 마지막 사건보다 뒤(지금)일 수 있다. 글·슬라이더·현재 사건을 같은 값으로 자른다.
  const atMs = Math.min(Math.max(positionMs, first), last);
  const at = replayAt(timeline, atMs);
  return (
    <section
      className="widget"
      aria-labelledby="replay-h"
      aria-keyshortcuts="Space"
      tabIndex={0}
      onKeyDown={(e) => {
        if (!replayKeyToggles({ key: e.key, isComposing: e.nativeEvent.isComposing, target: e.target as { tagName?: string; isContentEditable?: boolean } })) return;
        e.preventDefault();
        onToggle();
      }}
    >
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="replay-h">
          인시던트 리플레이
        </h2>
        <span className="actions badge">{countText(known, timeline.length, '개 사건')}</span>
      </div>
      <div className="widget-body cmd-panel">
        {timeline.length === 0 ? (
          <p className="t-sm muted">{known ? '이 기간에 재생할 사건이 없습니다.' : '사건을 받지 못해 재생할 수 없습니다.'}</p>
        ) : (
          <>
            <div className="row wrap" style={{ gap: 12, alignItems: 'center' }}>
              <button className="btn btn-primary btn-sm" type="button" onClick={onToggle}>
                <i className={`ic ${playing ? 'ic-pause' : 'ic-play'}`} aria-hidden="true" />
                {playing ? '일시정지' : '재생'}
              </button>
              <button className="btn btn-outline btn-sm" type="button" onClick={() => onSeek(first)}>
                처음으로
              </button>
              <label className="row t-sm" style={{ gap: 8 }}>
                속도
                <select className="input audit-speed" value={speed} onChange={(e) => onSpeed(Number(e.currentTarget.value))}>
                  {REPLAY_SPEEDS.map((s) => (
                    <option key={s.speed} value={s.speed}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
              <span className="t-sm muted" aria-live={playing ? 'off' : 'polite'}>
                {elapsedLabel(first, atMs)} / {elapsedLabel(first, last)}
              </span>
              <span className="t-sm">{exact(atMs)}</span>
            </div>
            <input className="audit-seek" type="range" min={first} max={last} step={1000} value={atMs} onChange={(e) => onSeek(Number(e.target.value))} aria-label="재생 위치" aria-valuetext={exact(atMs)} />
            <ol className="audit-timeline">
              {timeline.map((e, i) => (
                <li key={`${e.atMs}:${e.kind}:${i}`} aria-current={i === at.index ? 'true' : undefined} className={i <= at.index ? undefined : 'is-ahead'}>
                  <span className="muted cmd-nowrap">{exact(e.atMs)}</span>
                  <span>
                    <strong>{e.label}</strong>
                    {e.detail ? <span className="muted"> {e.detail}</span> : null}
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </section>
  );
}
