'use client';
// SCR-026 고른 회차의 실시간 집계(d5 §6.9): 회차 고르기, 갱신 표시, 숫자 타일, 분당 판매와 구역별 잔여석.
// 첫 로딩·성공·오류(5xx·네트워크)·수동 새로고침을 두고, 조회가 실패해도 마지막 값은 지우지 않는다.
// 오픈 전·판매 중·종료는 회차의 saleStatus로 가른다. 응답에 없는 매출·구역 판매 대상 좌석 수는 만들지 않는다.
import Link from 'next/link';
import { routes } from '@/shared/config/routes';
import { freshnessOf, LIVE_STALE_FAILURES } from '../model/live-poll';
import { liveValuesOf, type SaleRound } from '../model/live';
import { MinuteSalesCard } from './MinuteSalesCard';
import { RefreshBadge } from './RefreshBadge';
import { SaleNotice, StaleNotice, TallyFailure } from './SaleNotices';
import { SectionsCard } from './SectionsCard';
import { TileGroups, TileSkeletons } from './TileGroups';
import { useLiveSnapshot } from './use-live-snapshot';

export interface RoundSalesPanelProps {
  productionId: string;
  rounds: readonly SaleRound[];
  selected: SaleRound;
  keep?: string;
}

export function RoundSalesPanel({ productionId, rounds, selected, keep }: RoundSalesPanelProps) {
  const { state, refresh, nowMs } = useLiveSnapshot(selected.eventId);
  const values = liveValuesOf(state.snapshot, selected.phase, selected);
  const firstLoading = state.loading && state.snapshot === null;
  // 판매 승인 전인 회차(판매 상태 없음)와 오픈 전 회차는 서버가 404로 답할 수 있다. 읽지 못한 것이 아니라 집계가 아직 없는 것이다
  const hasNoTallyYet = state.error?.status === 404 && (selected.phase === 'unknown' || selected.phase === 'before');
  const errorOnly = !firstLoading && state.snapshot === null && state.error !== null && !hasNoTallyYet;
  const fresh = state.snapshot !== null && nowMs > 0 ? freshnessOf(state.snapshot, nowMs, state.failures) : { stale: state.failures >= LIVE_STALE_FAILURES && !hasNoTallyYet, ageSeconds: null };

  return (
    <section className="col" style={{ gap: 16 }} aria-labelledby="live-h">
      <div className="flex flex-col gap-2.5 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-3">
        <div className="flex flex-col gap-2.5 md:flex-row md:flex-wrap md:items-center md:gap-x-4">
          <h2 className="t-lg" id="live-h">
            실시간 판매 현황
          </h2>
          <nav className="row wrap" style={{ gap: 6 }} aria-label="회차 고르기">
            {rounds.map((r) => (
              <Link
                key={r.eventId}
                className={r.eventId === selected.eventId ? 'chip chip-sm is-selected' : 'chip chip-sm'}
                href={roundHref(productionId, keep, r.eventId)}
                aria-current={r.eventId === selected.eventId ? 'page' : undefined}
                scroll={false}
              >
                {r.startsAtText}
              </Link>
            ))}
          </nav>
        </div>
        <div className="row wrap" style={{ gap: '6px 10px' }}>
          <RefreshBadge loading={firstLoading} stale={fresh.stale} ageSeconds={fresh.ageSeconds} />
          <span className="badge badge-outline">잠정</span>
          <button className="btn btn-outline btn-sm" type="button" onClick={refresh} disabled={state.fetching} aria-busy={state.fetching}>
            <i className="ic ic-refresh" aria-hidden="true" />
            새로고침
          </button>
        </div>
      </div>

      {!firstLoading || selected.phase === 'before' ? (
        <SaleNotice phase={selected.phase} hasNoTallyYet={hasNoTallyYet} openAtText={selected.openAtText} asOfText={values.asOfText} productionId={productionId} />
      ) : null}

      {fresh.stale && state.snapshot !== null ? <StaleNotice reason={state.error?.message ?? null} fetching={state.fetching} onRetry={refresh} /> : null}

      {firstLoading ? <TileSkeletons /> : <TileGroups tiles={values.tiles} tilesXl={values.tilesXl} stale={fresh.stale} asOf={values.asOfText} />}

      {errorOnly ? (
        <TallyFailure message={state.error?.message ?? null} fetching={state.fetching} onRetry={refresh} />
      ) : (
        <>
          <div className="flex flex-col gap-4 xl:grid xl:grid-cols-2 xl:items-start xl:gap-5">
            <MinuteSalesCard points={values.minutes} summary={values.chartSummary} round={selected} isLoading={firstLoading} />
            <SectionsCard sections={values.sections} total={values.sectionsTotal} phase={selected.phase} isLoading={firstLoading} />
          </div>

          <p className="t-xs muted">
            개인정보와 봇 탐지 정보는 보이지 않습니다. 구역별 판매 대상 좌석 수와 열 묶음은 응답에 없어 남은 좌석만 보입니다. 다른 파트너사와 비교하지 않으며, 확정 숫자는 회차가 끝난 뒤 판매
            요약에서 봅니다.
          </p>
        </>
      )}
    </section>
  );
}

function roundHref(productionId: string, keep: string | undefined, eventId: string): string {
  const q = new URLSearchParams(keep ?? '');
  q.set('round', eventId);
  return `${routes.eventTab(productionId, 'live')}?${q.toString()}`;
}
