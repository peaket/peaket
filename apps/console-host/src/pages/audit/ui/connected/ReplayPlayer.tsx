// 인시던트 리플레이 플레이어(SCR-031, d5 §7.4, control-tower §7): 경보·명령·체크포인트를 한 시간축에 놓고 재생한다.
// 휴대폰 배치에는 그리지 않는다(d5 §3.9). 사건 글은 텍스트 노드로만 그린다.
import type { ReactNode } from 'react';
import { countText } from '@/shared/lib/count';
import { kstExact } from '@/shared/lib/kst';
import { heldAt, replayAt, replayKeyToggles, type ReplayScene } from '../../model/replay';
import { REPLAY_SPEEDS } from '../../model/use-replay';
import { ReplayChart } from './ReplayChart';
import { ReplayEventList } from './ReplayEventList';

function elapsedLabel(fromMs: number, atMs: number): string {
  const s = Math.max(0, Math.floor((atMs - fromMs) / 1000));
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}
const exact = (ms: number): string => kstExact(new Date(ms).toISOString());

/** 요약에 이름을 적는 수. 나머지는 '외 n건'으로 줄인다 */
const NAMED = 3;
const namesText = (names: readonly string[]): string => [names.slice(0, NAMED).join(', '), ...(names.length > NAMED ? [`외 ${names.length - NAMED}건`] : [])].join(' ');

function HeldFact({ label, names }: { label: string; names: readonly string[] }) {
  return (
    <div className="replay-fact">
      <dt>{label}</dt>
      <dd>
        <strong>{names.length}건</strong>
        {names.length > 0 ? <span className="muted"> {namesText(names)}</span> : null}
      </dd>
    </div>
  );
}

export interface ReplayPlayerProps {
  scene: ReplayScene;
  /** 거짓이면 명령을 아직 받지 못했다('0개'가 아니다) */
  known?: boolean;
  /** 빠진 것이 있을 때의 안내 */
  notice?: ReactNode;
  layout: 'phone' | 'tablet' | 'desktop';
  positionMs: number;
  playing: boolean;
  speed: number;
  onToggle: () => void;
  onSeek: (ms: number) => void;
  onSpeed: (speed: number) => void;
}

function EmptyReplay({ known }: { known: boolean }) {
  if (!known) return <p className="t-sm muted">사건을 받지 못해 재생할 수 없습니다.</p>;
  return (
    <div className="state">
      <h3 className="t-md">이 기간에 재생할 사건이 없습니다</h3>
      <p className="t-sm muted">위 거르기에서 기간을 ‘최근 7일’이나 ‘전체’로 넓히거나, 회차를 ‘모든 회차와 전체 명령’으로 바꿔 보세요. 그때 걸린 경보와 낸 명령이 여기에 시간 순서로 나타납니다.</p>
    </div>
  );
}

export function ReplayPlayer({ scene, known = true, notice, layout, positionMs, playing, speed, onToggle, onSeek, onSpeed }: ReplayPlayerProps) {
  if (layout === 'phone') return null;
  const { events, startMs, endMs } = scene;
  // 처음 열 때 위치가 축의 끝보다 뒤(지금)일 수 있다. 글·그림·슬라이더·현재 사건을 같은 값으로 자른다.
  const atMs = Math.min(Math.max(positionMs, startMs), endMs);
  const { index } = replayAt(events, atMs);
  const firing = heldAt(scene.alerts, atMs);
  const held = heldAt(scene.commands, atMs);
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
        <span className="actions badge">{countText(known, events.length, '개 사건')}</span>
      </div>
      <div className="widget-body cmd-panel">
        <p className="t-sm">사고가 났던 때를 처음부터 다시 돌려 보는 화면입니다. 어떤 경보가 걸렸고, 그때 무슨 명령을 냈고, 경보가 언제 풀렸는지 한 시간축에서 봅니다.</p>
        {notice}
        {events.length === 0 ? (
          <EmptyReplay known={known} />
        ) : (
          <>
            <div className="row wrap" style={{ gap: 12, alignItems: 'center' }}>
              <button className="btn btn-primary btn-sm" type="button" onClick={onToggle}>
                <i className={`ic ${playing ? 'ic-pause' : 'ic-play'}`} aria-hidden="true" />
                {playing ? '일시정지' : '재생'}
              </button>
              <button className="btn btn-outline btn-sm" type="button" onClick={() => onSeek(startMs)}>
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
                {elapsedLabel(startMs, atMs)} / {elapsedLabel(startMs, endMs)}
              </span>
              <span className="t-sm">{exact(atMs)}</span>
            </div>
            <dl className="replay-facts" aria-label="이 시각의 상태">
              <HeldFact label="걸려 있는 경보" names={firing.map((a) => `${a.severity} ${a.title}`)} />
              <HeldFact label="적용 중인 명령" names={held.map((c) => c.label)} />
            </dl>
            <ReplayChart
              scene={scene}
              atMs={atMs}
              currentIndex={index}
              onSeek={onSeek}
              positionText={`${exact(atMs)}, 걸려 있는 경보 ${firing.length}건, 적용 중인 명령 ${held.length}건`}
            />
            <ReplayEventList events={events} currentIndex={index} onSeek={onSeek} />
          </>
        )}
      </div>
    </section>
  );
}
