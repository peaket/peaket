// F-04-17 운영 재생 화면. 정본: docs/features/forensic-replay.md §2.1~§2.3·§3.4, d5 §7.17.
// 받은 파일을 해독·검증한 세션으로 좌석 리플레이·타임라인·교차 필터를 그린다. 파일과 세션은 이 화면 메모리에만 둔다.
// F-04-17 2차(정본 §2.1 '연결의 뜻'·'배치'): 조건은 교차 필터 값·타임라인 구간·후보 패널이 고른 세션 셋이고 이 화면이 들고 있다.
// 교차 필터 요약·후보 패널은 필터 + 구간, 요약·타임라인 막대는 여기에 고른 세션까지 쓴다. 타임라인 막대는 자기 구간으로 거르지 않는다.
// F-04-17 3차-가(정본 §2.1 '좌석맵 replay 변형'): 좌석맵 구역 상자·[고르기 지우기]는 교차 필터 패널 값의 구역 조건을 바꾼다(체크 상자도 함께 바뀐다).
// 배치는 데스크톱 두 열, 태블릿 한 열(같은 트리라 크기가 바뀌어도 패널이 다시 붙지 않는다), 휴대폰은 요약만 두고 교차 필터·후보 패널 대신 안내 카드다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ForensicSource } from '../lib/forensics/events.ts';
import { reconstructAt } from '../lib/forensics/checkpoint.ts';
import { useLayout } from '../lib/layout.ts';
import { matchingRows, timelineSeries, type ReplayFilter } from '../lib/replay/crossfilter.ts';
import { conditionFilter, sessionKeep, timelineFilter } from '../lib/replay/linking.ts';
import { advancePlayback, initialPlayback } from '../lib/replay/playback.ts';
import type { PerfSample } from '../lib/replay/perf.ts';
import { droppedNotice, type ReplaySession } from '../lib/replay/session.ts';
import { CandidatePanel } from './CandidatePanel';
import { PerfStrip } from './PerfStrip';
import { ReplayFilters, ReplaySummary } from './ReplayFilters';
import { ReplayTimeline } from './ReplayTimeline';
import { SeatReplay } from './SeatReplay';
import { useCandidateWorkerHost } from './useCandidateWorker';

/** 데스크톱은 왼쪽 좌석 리플레이·타임라인, 오른쪽 교차 필터·요약·후보 패널이다. 태블릿·휴대폰은 한 열로 쌓는다 */
const DESKTOP_COLUMNS = 'minmax(0, 1fr) minmax(320px, 420px)';
const STACKED_COLUMNS = 'minmax(0, 1fr)';

export function ReplayMain({ session }: { session: ReplaySession }) {
  const { layout } = useLayout();
  const [playback, setPlayback] = useState(() => initialPlayback(session.bounds));
  // 교차 필터 패널 값(체크 상자). 시간 차원은 타임라인 구간이 정한다(conditionFilter)
  const [filter, setFilter] = useState<ReplayFilter>(() => ({
    fromMs: session.bounds.fromMs,
    toMs: session.bounds.toMs,
  }));
  const [highlight, setHighlight] = useState<readonly number[]>([]);
  // 후보 패널이 고른 세션. null이면 고르기가 없다
  const [selected, setSelected] = useState<ReadonlySet<number> | null>(null);
  const candidateWorker = useCandidateWorkerHost();
  const lastFrame = useRef<number | null>(null);
  const keep = useMemo(() => new Uint8Array(session.columns.t_ms.length).fill(1), [session.columns]);
  const perfSample = useMemo<PerfSample>(() => ({ filterMs: [], frameMs: [], longTasks: 0 }), []);

  // 좌석맵 구역 상자는 앞 구역 조건을 바꾸고, undefined면 구역 조건을 지운다. 다른 조건은 그대로다
  const onSelectSections = useCallback((sections: readonly number[] | undefined) => {
    setFilter((current) => {
      const next = { ...current };
      if (sections === undefined) delete next.sections;
      else next.sections = [...sections];
      return next;
    });
  }, []);

  // 빈 점등을 다시 받으면 상태를 그대로 둔다(같은 빈 목록으로 좌석맵을 다시 그리지 않게)
  const onHighlight = useCallback((seats: readonly number[]) => {
    setHighlight((current) => (current.length === 0 && seats.length === 0 ? current : seats));
  }, []);

  useEffect(() => {
    let frame = 0;
    const tick = (now: number): void => {
      const previous = lastFrame.current;
      if (previous !== null) setPlayback((state) => advancePlayback(state, now - previous, session.bounds));
      lastFrame.current = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      lastFrame.current = null;
    };
  }, [session.bounds]);

  const seatState = useMemo(
    () => reconstructAt(session.checkpoints, session.columns, playback.playheadMs),
    [session.checkpoints, session.columns, playback.playheadMs],
  );
  // 재생 틱마다 바뀌는 것은 재생 위치뿐이라 구간(playback.range)이 같으면 조건도 같은 값으로 둔다
  const range = playback.range;
  // 교차 필터 차원은 여기서 한 번만 거르고(matched), 요약·막대·후보 패널에는 시간 조건만 넘긴다(FX-T5)
  const matched = useMemo(() => matchingRows(session.columns, keep, timelineFilter(filter, session.bounds)), [session.columns, keep, filter, session.bounds]);
  const condition = useMemo(() => conditionFilter({}, range, session.bounds), [range, session.bounds]);
  const summaryKeep = useMemo(() => sessionKeep(session.columns, matched, selected), [session.columns, matched, selected]);
  const buckets = useMemo(
    () => timelineSeries(session.columns, summaryKeep, session.bounds),
    [session.columns, summaryKeep, session.bounds],
  );

  const phone = layout === 'phone';
  const source = session.meta.source;

  return (
    <main id="main" className="col" style={{ gap: 12, padding: '12px 16px 20px' }}>
      {session.dropped > 0 ? (
        <div className="banner banner-warning" role="status" aria-live="polite">
          <div className="banner-body">{droppedNotice(session.dropped)}</div>
        </div>
      ) : null}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: layout === 'desktop' ? DESKTOP_COLUMNS : STACKED_COLUMNS,
          gap: 16,
          alignItems: 'start',
        }}
      >
        <div className="col" style={{ gap: 16, minWidth: 0 }}>
          <SeatReplay
            state={seatState}
            seatCount={session.meta.seatCount}
            playheadMs={playback.playheadMs}
            highlight={highlight}
            columns={session.columns}
            keep={keep}
            sections={filter.sections}
            onSelectSections={onSelectSections}
          />
          {phone ? <ReplaySummary columns={session.columns} keep={summaryKeep} source={source} filter={condition} /> : null}
          <ReplayTimeline playback={playback} bounds={session.bounds} buckets={buckets} onChange={setPlayback} />
        </div>
        <div className="col" style={{ gap: 16, minWidth: 0 }}>
          {phone ? (
            <PhoneNotice source={source} />
          ) : (
            <>
              <ReplayFilters
                columns={session.columns}
                keep={keep}
                source={source}
                filter={filter}
                onFilterChange={setFilter}
                summaryFilter={condition}
                summaryKeep={summaryKeep}
              />
              <CandidatePanel
                columns={session.columns}
                keep={matched}
                source={source}
                bounds={session.bounds}
                filter={condition}
                worker={candidateWorker}
                onHighlight={onHighlight}
                onSelectSessions={setSelected}
              />
            </>
          )}
        </div>
      </div>
      <PerfStrip sample={perfSample} />
    </main>
  );
}

/** 휴대폰 안내 카드(정본 §2.1 '배치', 퍼블리싱 보드 SCR-069-m 글). 불러온 파일은 주소로 옮길 수 없어 [링크 복사]를 두지 않는다 */
function PhoneNotice({ source }: { source: ForensicSource }) {
  // 합성 원천의 후보 패널 이름은 '봇 후보', 조사·연구 원천은 '후보 패널'이다(뒤에 붙는 '는'·'은'이 달라 글 전체를 고른다)
  const notice =
    source === 'SYNTHETIC'
      ? '교차 필터와 봇 후보는 태블릿이나 데스크톱에서 봅니다'
      : '교차 필터와 후보 패널은 태블릿이나 데스크톱에서 봅니다';
  return (
    <div className="card-flat col" style={{ gap: 8, padding: 16, textAlign: 'center', alignItems: 'center' }}>
      <i className="ic ic-tablet ic-24 muted" aria-hidden="true" />
      <p className="t-md fw-b">{notice}</p>
      <p className="t-sm muted">휴대폰에서는 좌석 리플레이·타임라인·요약만 보입니다</p>
    </div>
  );
}
