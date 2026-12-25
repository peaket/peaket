'use client';
// SCR-037 현장 운영 탭의 실제 경로(F-05-8).
// - GET /v1/partner/events/{eventId}/gate-status: 기기 준비·마지막 동기화·업로드 대기·구역별 입장·거부 사유·이상 표시 수·부스/예외 통과·마감.
// - PUT /v1/partner/events/{eventId}/device-placements/{deviceId}: 기기 배치 바꾸기(PlacementLive).
// - GET /v1/partner/events/{eventId}/flags: 이상 표시 목록(커서 '더 보기').
// 응답에 없는 값(전체 티켓 수·비율·로그인·점검 시각·확인 필요 건수)은 지어내지 않고 OpsPanel이 '원천 없음'으로 보인다.
// 현황은 10초, 이상 표시 첫 장은 30초마다 갱신한다(model/ops-poll.ts). 실패해도 마지막 값은 지우지 않고 '오래된 값'으로 표시한다.
import { useState } from 'react';
import { ageTextOf, gateViewOf, kstClockOf, type OpsPlacementView, type OpsRound } from '../model/ops-view';
import { opsStatusFreshnessOf } from '../model/ops-poll';
import { OpsPanel } from './OpsPanel';
import { PlacementLive } from './PlacementLive';
import { useFlags, useGateStatus } from './use-live-ops';

export interface LiveOpsPanelProps {
  eventId: string;
  round: OpsRound;
}

export function LiveOpsPanel({ eventId, round }: LiveOpsPanelProps) {
  const { state, refresh, nowMs } = useGateStatus(eventId);
  const flags = useFlags(eventId);
  const [editing, setEditing] = useState<OpsPlacementView | null>(null);
  const [placed, setPlaced] = useState<string | null>(null);
  const clock = nowMs || Date.now();
  const fresh = opsStatusFreshnessOf(state, clock);
  const view = state.data === null ? null : gateViewOf(state.data, round, clock);

  if (view === null) {
    if (state.error !== null && !state.loading) {
      const notFound = state.error.includes('찾을 수 없습니다');
      return (
        <section className="card state" role="alert">
          <h3 className="t-md fw-b">{notFound ? '회차를 찾을 수 없습니다' : '현장 운영 값을 불러오지 못했습니다'}</h3>
          <p className="t-sm muted">{notFound ? '없는 회차이거나 다른 파트너의 회차입니다.' : state.error}</p>
          <button className="btn btn-secondary" type="button" onClick={refresh} disabled={state.fetching} aria-busy={state.fetching}>
            <i className="ic ic-refresh" aria-hidden="true" />
            다시 시도
          </button>
        </section>
      );
    }
    return (
      <p className="t-sm muted" role="status" aria-live="polite">
        현장 운영 값을 불러오는 중입니다…
      </p>
    );
  }

  const updated =
    state.updatedAt === null || fresh.ageSeconds === null ? '아직' : `${kstClockOf(state.updatedAt) ?? '—'} · ${ageTextOf(fresh.ageSeconds)}`;
  const flagsSub = `30초마다 갱신 · ${flags.fetchedAt === null ? '아직 읽지 못함' : `마지막 ${kstClockOf(flags.fetchedAt) ?? '—'}`}`;
  const stale = fresh.stale;
  const flagsEmpty = flags.loading && flags.rows.length === 0
    ? <p className="t-sm muted px-4 py-4 lg:px-5" role="status">이상 표시를 불러오는 중입니다…</p>
    : flags.error !== null && flags.rows.length === 0
      ? <FlagsRetry text={flags.error} onRetry={flags.retry} loading={flags.loading} />
      : undefined;

  function closePlacement(text: string | null) {
    setEditing(null);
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
        />
      ) : null}
      <OpsPanel
        onEditPlacement={(placement) => {
          setPlaced(null);
          setEditing(placement);
        }}
        view={{ ...view, flags: flags.rows, flagsSub, stale }}
        flagsSub={flagsSub}
        flagsEmpty={flagsEmpty}
        flagsFooter={
          flags.rows.length > 0 ? (
            <div className="col gap-2 px-4 py-3 lg:px-5">
              {flags.error !== null ? <p className="t-sm tx-danger" role="alert">{flags.error}</p> : null}
              <div className="row wrap" style={{ gap: 8 }}>
                {flags.nextCursor !== null ? (
                  <button className="btn btn-outline btn-sm" type="button" onClick={flags.more} disabled={flags.loadingMore} aria-busy={flags.loadingMore}>
                    <i className="ic ic-chevron-down" aria-hidden="true" />
                    {flags.loadingMore ? '불러오는 중…' : '이상 표시 더 보기'}
                  </button>
                ) : null}
                <button className="btn btn-ghost btn-sm" type="button" onClick={flags.retry} disabled={flags.loading || flags.loadingMore}>
                  {flags.error !== null ? '다시 불러오기' : '이상 표시 새로고침'}
                </button>
              </div>
            </div>
          ) : null
        }
        statusBar={
          <>
            {placed ? (
              <div className="banner banner-success" role="status">
                <i className="ic ic-check-circle" aria-hidden="true" />
                <div className="banner-body">{placed}</div>
              </div>
            ) : null}
            <div className="row between wrap" role="group" aria-label="현장 값 갱신" style={{ gap: 8 }}>
              <span className="row wrap t-xs muted" style={{ gap: 8 }}>
                <span>
                  마지막 갱신 <span className="num">{updated}</span>
                </span>
                {stale ? <span className="badge badge-warning">오래된 값</span> : <span className="badge badge-outline">10초마다 갱신</span>}
              </span>
              <button className="btn btn-outline btn-sm" type="button" onClick={refresh} disabled={state.fetching} aria-busy={state.fetching}>
                <i className="ic ic-refresh" aria-hidden="true" />
                새로고침
              </button>
            </div>

            {state.error !== null ? (
              <div className="banner banner-warning" role="status">
                <i className="ic ic-clock" aria-hidden="true" />
                <div className="banner-body">
                  <span className="banner-title">지금 값을 읽지 못해 마지막으로 읽은 값을 보여 줍니다</span>
                  {state.error}
                </div>
              </div>
            ) : stale ? (
              <div className="banner banner-warning" role="status">
                <i className="ic ic-clock" aria-hidden="true" />
                <div className="banner-body">
                  <span className="banner-title">30초 넘게 새 값을 받지 못했습니다</span>
                  10초마다 다시 확인합니다. 값이 계속 비어 있으면 새로고침을 눌러 주세요.
                </div>
              </div>
            ) : null}
          </>
        }
      />
    </>
  );
}

function FlagsRetry({ text, onRetry, loading }: { text: string; onRetry: () => void; loading: boolean }) {
  return (
    <div className="card state lg:rounded-none lg:border-x-0 lg:border-b-0 lg:bg-transparent" role="alert">
      <h4 className="t-md fw-b">이상 표시를 불러오지 못했습니다</h4>
      <p className="t-sm muted">{text}</p>
      <button className="btn btn-outline btn-sm" type="button" onClick={onRetry} disabled={loading} aria-busy={loading}>
        <i className="ic ic-refresh" aria-hidden="true" />
        다시 시도
      </button>
    </div>
  );
}
