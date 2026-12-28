'use client';
// SCR-037 현장 운영 탭의 실제 경로(F-05-8). 두 원천을 읽어 OpsPanel에 잇고, 배치 바꾸기 창을 연다.
// - GET /v1/partner/events/{eventId}/gate-status: 기기 준비·마지막 동기화·업로드 대기·구역별 입장·거부 사유·이상 표시 수·부스/예외 통과·마감.
// - PUT·DELETE /v1/partner/events/{eventId}/device-placements/{deviceId}: 기기 배치 바꾸기(PlacementLive)와 빼기(PlacementRemove).
// - GET /v1/partner/events/{eventId}/flags: 이상 표시 목록(커서 '더 보기').
// 응답에 없는 값은 지어내지 않고 OpsPanel이 '정보 없음'으로 보인다.
// 현황과 이상 표시 첫 장은 10초마다 갱신한다(model/ops-poll.ts). 실패해도 마지막 값은 지우지 않고 '오래된 값'으로 표시한다.
import { useState } from 'react';
import { gateViewOf } from '../model/gate-view';
import { opsStatusFreshnessOf } from '../model/ops-poll';
import { ageTextOf, kstClockOf } from '../model/ops-read';
import type { OpsRound } from '../model/ops-rounds';
import type { OpsPlacementView } from '../model/ops-view';
import { FlagsFooter, flagsEmptyOf } from './LiveFlags';
import { OpsPanel } from './OpsPanel';
import { OpsStatusBar } from './OpsStatusBar';
import { PlacementLive } from './PlacementLive';
import { PlacementRemove } from './PlacementRemove';
import { useFlags, useGateStatus } from './use-live-ops';

export interface LiveOpsPanelProps {
  eventId: string;
  round: OpsRound;
}

export function LiveOpsPanel({ eventId, round }: LiveOpsPanelProps) {
  const { state, refresh, nowMs } = useGateStatus(eventId);
  const flags = useFlags(eventId);
  const [editing, setEditing] = useState<OpsPlacementView | null>(null);
  const [removing, setRemoving] = useState<OpsPlacementView | null>(null);
  const [placed, setPlaced] = useState<string | null>(null);
  const clock = nowMs || Date.now();
  const fresh = opsStatusFreshnessOf(state, clock);
  const view = state.data === null ? null : gateViewOf(state.data, round, clock);

  if (view === null) {
    if (state.error !== null && !state.loading) return <OpsFailure error={state.error} onRetry={refresh} fetching={state.fetching} />;
    return (
      <p className="t-sm muted" role="status" aria-live="polite">
        현장 운영 값을 불러오는 중입니다…
      </p>
    );
  }

  const updatedText =
    state.updatedAt === null || fresh.ageSeconds === null ? '아직' : `${kstClockOf(state.updatedAt) ?? '—'} · ${ageTextOf(fresh.ageSeconds)}`;
  const flagsSub = `${flags.isPollPaused ? '더 보기를 편 동안 자동 갱신 멈춤' : '10초마다 갱신'} · ${flags.fetchedAt === null ? '아직 읽지 못함' : `마지막 ${kstClockOf(flags.fetchedAt) ?? '—'}`}`;

  function closePlacement(text: string | null) {
    setEditing(null);
    setRemoving(null);
    setPlaced(text);
    // 바꾸지 않고 닫았어도 그사이 다른 사람이 바꿨을 수 있다
    refresh();
  }

  return (
    <>
      {editing ? (
        <PlacementLive
          eventId={eventId}
          placement={editing}
          gateZones={view.gateZones}
          reentryAllowed={round.reentryAllowed}
          onClose={() => closePlacement(null)}
          onDone={closePlacement}
          onRemove={(placement) => {
            setEditing(null);
            setRemoving(placement);
          }}
        />
      ) : null}
      {removing ? <PlacementRemove eventId={eventId} placement={removing} onClose={() => closePlacement(null)} onDone={closePlacement} /> : null}
      <OpsPanel
        onEditPlacement={(placement) => {
          setPlaced(null);
          setEditing(placement);
        }}
        view={{ ...view, flags: flags.rows, flagsSub, stale: fresh.stale }}
        flagsSub={flagsSub}
        flagsEmpty={flagsEmptyOf(flags)}
        flagsFooter={flags.rows.length > 0 ? <FlagsFooter flags={flags} /> : null}
        statusBar={<OpsStatusBar placedText={placed} updatedText={updatedText} isStale={fresh.stale} error={state.error} isFetching={state.fetching} onRefresh={refresh} />}
      />
    </>
  );
}

/** 값을 한 번도 받지 못했다 */
function OpsFailure({ error, onRetry, fetching }: { error: string; onRetry: () => void; fetching: boolean }) {
  const notFound = error.includes('찾을 수 없습니다');
  return (
    <section className="card state" role="alert">
      <h3 className="t-md fw-b">{notFound ? '회차를 찾을 수 없습니다' : '현장 운영 값을 불러오지 못했습니다'}</h3>
      <p className="t-sm muted">{notFound ? '없는 회차이거나 다른 파트너의 회차입니다.' : error}</p>
      <button className="btn btn-secondary" type="button" onClick={onRetry} disabled={fetching} aria-busy={fetching}>
        <i className="ic ic-refresh" aria-hidden="true" />
        다시 시도
      </button>
    </section>
  );
}
