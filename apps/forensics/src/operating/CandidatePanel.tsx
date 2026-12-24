// F-04-18 후보 패널. 정본: docs/features/forensic-replay.md §2.1~§2.3, d5 §7.17.
// 합성은 산점도, 연구는 한 축 분포, 조사는 단계별 기준선을 그리고, 같은 모델에서 표를 만든다.
// F-04-17 2차(정본 §2.1 '연결의 뜻'): 고르기는 영역·구간·칸을 값으로 들고, 조건(교차 필터 + 타임라인 구간)이 바뀌면 같은 고르기로 세션을 다시 센다.
// 고른 세션과 그 좌석은 효과에서 재생 화면에 올린다(그리는 도중에 부모 상태를 바꾸지 않는다). 패널이 떨어지면 고르기와 점등을 지운다.
import { memo, useEffect, useMemo, useState } from 'react';
import type { EventColumns, ForensicSource } from '../lib/forensics/events.ts';
import {
  candidateNotice,
  candidatePanelKind,
  candidateTableRows,
  histogramRows,
  panelSections,
  precisionNotice,
  seatsOfSessions,
  selectionStats,
  type SelectionStats,
} from '../lib/replay/candidate.ts';
import { matchingRows, type ReplayFilter } from '../lib/replay/crossfilter.ts';
import { selectedSessions, type CandidateSelection } from '../lib/replay/linking.ts';
import type { ReplayBounds } from '../lib/replay/session.ts';
import { DistributionPlot } from './DistributionPlot';
import { ReplayTable } from './ReplayTable';
import { ScatterPlot } from './ScatterPlot';
import { StepBaseline } from './StepBaseline';
import { useCandidateWorker, type CandidateWorkerHost } from './useCandidateWorker';

/** 재생 틱마다 바뀌는 값을 받지 않으므로 조건이 바뀔 때만 다시 그린다(FX-T5) */
export const CandidatePanel = memo(function CandidatePanel({
  columns,
  keep,
  source,
  bounds,
  filter,
  worker,
  onHighlight,
  onSelectSessions,
}: {
  columns: EventColumns;
  keep: Uint8Array;
  source: ForensicSource;
  bounds: ReplayBounds;
  /** 교차 필터 + 타임라인 구간 조건(정본 §2.1). 후보 패널은 자기 고르기로 점을 거르지 않는다 */
  filter?: ReplayFilter;
  /** 재생 화면이 든 후보 Worker(패널이 다시 붙어도 같은 Worker를 쓴다) */
  worker: CandidateWorkerHost;
  onHighlight: (seats: readonly number[]) => void;
  /** 고른 세션(고르기가 없으면 null). 요약·타임라인 막대가 이 세션의 사건만 센다 */
  onSelectSessions?: (sessions: ReadonlySet<number> | null) => void;
}) {
  const sections = panelSections(source);
  const kind = candidatePanelKind(source);
  const wantedKeep = useMemo(
    () => matchingRows(columns, keep, filter ?? { fromMs: bounds.fromMs, toMs: bounds.toMs }),
    [columns, keep, filter, bounds],
  );
  // 고르기·점등·기준선은 화면에 있는 모델과 같은 조건(candidateKeep)으로 센다
  const { model, keep: candidateKeep, pending } = useCandidateWorker(columns, wantedKeep, source, worker);
  const [selection, setSelection] = useState<CandidateSelection | null>(null);
  const [showTable, setShowTable] = useState(true);

  // 같은 고르기를 지금 조건의 점·keep으로 다시 센다
  const chosen = useMemo(
    () => (selection === null ? null : selectedSessions(selection, columns, candidateKeep, model.points)),
    [selection, columns, candidateKeep, model.points],
  );
  const stats: SelectionStats | null = useMemo(
    () => (selection?.kind === 'scatter' ? selectionStats(model.points, selection.bounds, model.totalBots) : null),
    [model, selection],
  );

  useEffect(() => {
    onHighlight(chosen === null ? [] : seatsOfSessions(columns, candidateKeep, chosen));
    onSelectSessions?.(chosen);
  }, [chosen, columns, candidateKeep, onHighlight, onSelectSessions]);

  // 휴대폰처럼 후보 패널이 없는 크기로 바뀌면 후보 고르기와 그 점등을 지운다(정본 §2.1 '크기가 바뀌어도')
  useEffect(
    () => () => {
      onHighlight([]);
      onSelectSessions?.(null);
    },
    [onHighlight, onSelectSessions],
  );

  const clear = (): void => {
    setSelection(null);
    onHighlight([]);
  };

  const title =
    kind === 'scatter' ? '봇 후보' : kind === 'distribution' ? '후보 분포' : '단계별 시간 대 정상 기준선';
  const summaryRows = candidateTableRows(model, stats ?? undefined);
  const distributionRows = model.histogram === null ? [] : histogramRows(model.histogram);

  return (
    <section className="widget" aria-labelledby="fx-cand-h" aria-busy={pending}>
      <div className="widget-head wrap">
        <h2 className="t-sm fw-b" id="fx-cand-h">
          {title}
        </h2>
        <div className="actions">
          <button className="btn btn-text btn-sm" type="button" onClick={() => setShowTable((value) => !value)}>
            표로 보기
          </button>
          <button className="btn btn-text btn-sm" type="button" onClick={clear}>
            고르기 지우기
          </button>
        </div>
      </div>
      <div className="widget-body col" style={{ gap: 8 }}>
        {sections.precision ? (
          <ScatterPlot
            points={model.points}
            onSelect={(next) => setSelection(next === null ? null : { kind: 'scatter', bounds: next })}
          />
        ) : null}
        {sections.histogram && model.histogram !== null ? (
          <DistributionPlot
            histogram={model.histogram}
            onSelect={(fromMs, toMs) => setSelection({ kind: 'distribution', fromMs, toMs })}
          />
        ) : null}
        {sections.baseline ? (
          <StepBaseline columns={columns} keep={candidateKeep} onSelectStage={(stage) => setSelection({ kind: 'baseline', stage })} />
        ) : null}
        {sections.precision ? (
          <p className="t-xs muted">가로: 입장 확정 → 첫 홀드 시도(ms, 로그 눈금) · 세로: 포인터 이동 엔트로피</p>
        ) : null}
        <p className="t-xs muted">{candidateNotice(source)}</p>
        {sections.precision ? (
          <p className="t-xs tx-warning" role="note">
            {precisionNotice()}
          </p>
        ) : null}
        {sections.precision && stats !== null ? (
          <p className="t-xs muted">
            고른 세션 {stats.sessions.toLocaleString('ko-KR')} · 정밀도 {stats.precision.toFixed(2)} · 재현율{' '}
            {stats.recall.toFixed(2)}
          </p>
        ) : null}
        {sections.deviceGroups && model.bursts.length > 0 ? (
          <ul className="col t-xs" style={{ gap: 2, margin: 0, padding: 0, listStyle: 'none' }}>
            {model.bursts.map((burst) => (
              <li key={burst.deviceGroup}>
                기기 묶음 #{burst.deviceGroup} · 세션 {burst.sessions} · 동시 시도 {burst.attempts}
              </li>
            ))}
          </ul>
        ) : null}
        {showTable ? (
          <ReplayTable
            caption="후보 요약(표로 보기)"
            columns={[
              { key: 'label', label: '항목', value: (row: { label: string; value: number | string }) => row.label },
              { key: 'value', label: '값', value: (row: { label: string; value: number | string }) => row.value },
            ]}
            rows={summaryRows}
          />
        ) : null}
        {showTable && model.histogram !== null ? (
          <ReplayTable
            caption="연구 분포(표로 보기)"
            columns={[
              { key: 'from', label: '시작', value: (row: { fromMs: number }) => row.fromMs },
              { key: 'to', label: '끝', value: (row: { toMs: number }) => row.toMs },
              { key: 'sessions', label: '세션', value: (row: { sessions: number }) => row.sessions },
            ]}
            rows={distributionRows}
          />
        ) : null}
      </div>
    </section>
  );
});
