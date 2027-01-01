'use client';
// SCR-026 고른 회차의 실시간 집계(d5 §6.9): 회차 고르기, 갱신 표시, 숫자 타일, 분당 판매와 구역별 잔여석.
// 첫 로딩·성공·오류(5xx·네트워크)·수동 새로고침을 두고, 조회가 실패해도 마지막 값은 지우지 않는다.
// 오픈 전·판매 중·종료는 회차의 saleStatus로 가른다. 응답에 없는 매출은 만들지 않는다.
// 판매를 시작하지 않은 회차는 집계를 묻지 않고 언제부터 볼 수 있는지만 알린다.
import { saleNotStartedText, type SaleNotStarted } from '@/shared/lib/sale-start';
import { BoxOfficeShare } from '@/widgets/box-office-share';
import { freshnessOf, LIVE_STALE_FAILURES } from '../model/live-poll';
import { liveValuesOf, type SaleRound } from '../model/live';
import { DailySalesCard } from './DailySalesCard';
import { MinuteSalesCard } from './MinuteSalesCard';
import { RefreshBadge } from './RefreshBadge';
import { RoundSection } from './RoundSection';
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

export function RoundSalesPanel(props: RoundSalesPanelProps) {
  const { notStarted } = props.selected;
  if (notStarted === null) return <RoundTally {...props} />;
  return (
    <RoundSection {...props}>
      <SaleNotStartedCard notStarted={notStarted} />
    </RoundSection>
  );
}

function SaleNotStartedCard({ notStarted }: { notStarted: SaleNotStarted }) {
  const { title, when } = saleNotStartedText(notStarted);
  return (
    <section className="card state" role="status">
      <span className="state-icon">
        <i className="ic ic-clock" aria-hidden="true" />
      </span>
      <h3 className="t-lg">{title}</h3>
      <p className="t-md fw-b">{when}</p>
      <p className="t-sm muted">
        판매를 시작하면 이 화면에서 판매·잔여 좌석, 대기 인원, 분당 판매와 구역별 잔여석을 약 1분 간격으로 봅니다.
        {notStarted.reason === 'SCHEDULED' ? ' 화면을 열어 두면 저절로 바뀝니다.' : null}
      </p>
    </section>
  );
}

type RoundTallyProps = RoundSalesPanelProps;

function RoundTally({ productionId, rounds, selected, keep }: RoundTallyProps) {
  const { state, refresh, nowMs } = useLiveSnapshot(selected.eventId);
  const values = liveValuesOf(state.snapshot, selected.phase, selected);
  const firstLoading = state.loading && state.snapshot === null;
  // 판매 승인 전인 회차(판매 상태 없음)와 오픈 전 회차는 서버가 404로 답할 수 있다. 읽지 못한 것이 아니라 집계가 아직 없는 것이다
  const hasNoTallyYet = state.error?.status === 404 && (selected.phase === 'unknown' || selected.phase === 'before');
  const errorOnly = !firstLoading && state.snapshot === null && state.error !== null && !hasNoTallyYet;
  const fresh = state.snapshot !== null && nowMs > 0 ? freshnessOf(state.snapshot, nowMs, state.failures) : { stale: state.failures >= LIVE_STALE_FAILURES && !hasNoTallyYet, ageSeconds: null };

  return (
    <RoundSection
      productionId={productionId}
      rounds={rounds}
      selected={selected}
      keep={keep}
      actions={
        <>
          <RefreshBadge loading={firstLoading} stale={fresh.stale} ageSeconds={fresh.ageSeconds} />
          <span className="badge badge-outline">잠정</span>
          <button className="btn btn-outline btn-sm" type="button" onClick={refresh} disabled={state.fetching} aria-busy={state.fetching}>
            <i className="ic ic-refresh" aria-hidden="true" />
            새로고침
          </button>
        </>
      }
    >
      {!firstLoading || selected.phase === 'before' ? (
        <SaleNotice phase={selected.phase} hasNoTallyYet={hasNoTallyYet} openAtText={selected.openAtText} asOfText={values.asOfText} productionId={productionId} />
      ) : null}

      {fresh.stale && state.snapshot !== null ? <StaleNotice reason={state.error?.message ?? null} fetching={state.fetching} onRetry={refresh} /> : null}

      {firstLoading ? <TileSkeletons /> : <TileGroups tiles={values.tiles} tilesXl={values.tilesXl} stale={fresh.stale} asOf={values.asOfText} />}
      {state.snapshot ? <BoxOfficeShare eventId={selected.eventId} soldSeats={state.snapshot.sold} /> : null}

      {errorOnly ? (
        <TallyFailure message={state.error?.message ?? null} fetching={state.fetching} onRetry={refresh} />
      ) : (
        <>
          <div className="flex flex-col gap-4 xl:grid xl:grid-cols-2 xl:items-start xl:gap-5">
            <MinuteSalesCard points={values.minutes} summary={values.chartSummary} round={selected} hasSold={(values.sold ?? 0) > 0} isLoading={firstLoading} />
            <SectionsCard sections={values.sections} total={values.sectionsTotal} phase={selected.phase} isLoading={firstLoading} />
          </div>

          <p className="t-xs muted">
            개인정보와 봇 탐지 정보는 보이지 않습니다. 다른 파트너사와 비교하지 않으며, 확정 숫자는 회차가 끝난 뒤 판매
            요약에서 봅니다.
          </p>
        </>
      )}
      {hasNoTallyYet ? null : <DailySalesCard key={selected.eventId} eventId={selected.eventId} />}
    </RoundSection>
  );
}
