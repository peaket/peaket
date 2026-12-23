'use client';
// SCR-026 실시간 판매 현황의 실제 API 경로. UUID 공연이고 ?state=가 없을 때만 이 화면을 쓴다(page가 고른다).
// GET /v1/partner/productions/{productionId}로 회차·판매 상태를 받고, 고른 회차의
// GET /v1/partner/events/{eventId}/live-snapshot을 1분마다 묻는다(d5 §6.9, docs/frontend.md §4.4.3).
// 첫 로딩·성공·오류(5xx·네트워크)·수동 새로고침을 두고, 조회가 실패해도 마지막 값은 지우지 않는다.
// 오픈 전·판매 중·종료는 회차의 saleStatus로 가른다. 응답에 없는 매출·구역 판매 대상 좌석 수는 만들지 않는다.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Skeleton, SkeletonGroup } from '@peaket/ds/Skeleton';
import { getPartnerProduction, type PartnerProductionOverview } from '@/shared/api/partner-live';
import { isNotFound, problemMessage } from '@/shared/api/problem';
import { routes } from '@/shared/config/routes';
import { SALE_REVIEW_BADGE, SALE_REVIEW_LABEL, type SaleReview } from '@/shared/lib/sale-review';
import { EventTabs } from '@/widgets/event-context';
import { LIVE_STALE_AFTER_MS, freshnessOf } from '../model/live-poll';
import { ageTextOf, liveValuesOf, reviewOfDetail, roundsOf, type SalePhase } from '../model/live';
import { MinuteChart, MinuteTable } from './MinuteChart';
import { SectionGrid, SectionTable } from './SectionGrid';
import { TileGroups, TileSkeletons } from './TileGroups';
import { ToggleCard } from './ToggleCard';
import { useLiveSnapshot } from './use-live-snapshot';

type DetailState =
  | { status: 'loading' }
  | { status: 'ready'; detail: PartnerProductionOverview }
  | { status: 'error'; message: string; notFound: boolean };

export function LiveSalesPage({ productionId, round, keep }: { productionId: string; round: string | null; keep?: string }) {
  const [detail, setDetail] = useState<DetailState>({ status: 'loading' });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setDetail({ status: 'loading' });
    void getPartnerProduction(productionId, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setDetail({ status: 'ready', detail: value });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setDetail({ status: 'error', message: problemMessage(error, '공연 정보를 불러오지 못했습니다.'), notFound: isNotFound(error) });
      },
    );
    return () => controller.abort();
  }, [productionId, reload]);

  const ready = detail.status === 'ready' ? detail.detail : null;
  const rounds = ready === null ? [] : roundsOf(ready);
  const selected = rounds.find((r) => r.eventId === round) ?? rounds[0] ?? null;
  const { state, refresh, nowMs } = useLiveSnapshot(selected?.eventId ?? null);

  if (detail.status === 'loading') {
    return (
      <div className="col gap-4">
        <SkeletonGroup label="공연 정보를 불러오는 중">
          <div className="col gap-2">
            <Skeleton height={16} width="22%" />
            <Skeleton variant="title" width="48%" />
            <Skeleton height={28} width="100%" />
          </div>
        </SkeletonGroup>
        <Skeleton height={92} />
        <Skeleton height={184} />
      </div>
    );
  }

  if (detail.status === 'error') {
    return (
      <section className="card state" role="alert">
        <h1 className="t-lg">{detail.notFound ? '공연을 찾을 수 없습니다' : '공연 정보를 불러오지 못했습니다'}</h1>
        <p className="t-sm muted">{detail.notFound ? '없는 공연이거나 다른 파트너의 공연입니다.' : detail.message}</p>
        {detail.notFound ? (
          <Link className="btn btn-outline" href={routes.events()}>
            공연 관리로 돌아가기
          </Link>
        ) : (
          <button className="btn btn-outline" type="button" onClick={() => setReload((n) => n + 1)}>
            다시 시도
          </button>
        )}
      </section>
    );
  }

  if (selected === null) {
    return (
      <section className="card state">
        <h1 className="t-lg">회차가 없습니다</h1>
        <p className="t-sm muted">실시간 판매 현황은 회차별로 집계합니다. 회차를 등록한 뒤 다시 열어 주세요.</p>
      </section>
    );
  }

  const values = liveValuesOf(state.snapshot, selected.phase, selected);
  const firstLoading = state.loading && state.snapshot === null;
  // 판매 승인 전인 회차(판매 상태 없음)와 오픈 전 회차는 서버가 404로 답할 수 있다. 읽지 못한 것이 아니라 집계가 아직 없는 것이다
  const hasNoTallyYet = state.error?.status === 404 && (selected.phase === 'unknown' || selected.phase === 'before');
  const errorOnly = !firstLoading && state.snapshot === null && state.error !== null && !hasNoTallyYet;
  const fresh = state.snapshot !== null && nowMs > 0 ? freshnessOf(state.snapshot, nowMs, state.failures) : { stale: state.failures >= 2 && !hasNoTallyYet, ageSeconds: null };
  const hasMinutes = values.minutes.length > 0;
  const hasSections = values.sections.length > 0;
  const roundLabel = `${selected.startsAtText} 회차`;

  return (
    <>
      <LiveHeader productionId={productionId} title={detail.detail.title} review={reviewOfDetail(detail.detail)} keep={keep} />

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

        {(!firstLoading || selected.phase === 'before') &&
          (hasNoTallyYet && selected.phase === 'unknown' ? (
            <NotApprovedBanner />
          ) : (
            <LiveBanner phase={selected.phase} openAtText={selected.openAtText} asOfText={values.asOfText} productionId={productionId} />
          ))}

        {fresh.stale && state.snapshot !== null && (
          <div className="banner banner-warning" role="status">
            <i className="ic ic-alert" aria-hidden="true" />
            <div className="banner-body">
              <span className="banner-title">갱신이 늦어 마지막 집계를 보여 주고 있습니다</span>
              {state.error?.message ?? '다시 확인하는 중입니다.'}
              <button className="btn btn-outline btn-sm" type="button" onClick={refresh} disabled={state.fetching} style={{ marginLeft: 8 }}>
                지금 다시 확인
              </button>
            </div>
          </div>
        )}

        {firstLoading ? <TileSkeletons /> : <TileGroups tiles={values.tiles} tilesXl={values.tilesXl} stale={fresh.stale} asOf={values.asOfText} />}

        {errorOnly ? (
          <ErrorCard message={state.error?.message ?? null} fetching={state.fetching} onRetry={refresh} />
        ) : (
          <>
            <div className="flex flex-col gap-4 xl:grid xl:grid-cols-2 xl:items-start xl:gap-5">
              <ToggleCard
                titleId="ch-h"
                title="분당 판매"
                sub={
                  <>
                    <span className="xl:hidden">{roundLabel} · </span>오픈부터 1분 단위 판매 매수 · 최근 180분까지
                  </>
                }
                chart={firstLoading ? <Skeleton className="h-[184px] md:h-[200px]" /> : hasMinutes ? <MinuteChart points={values.minutes} summary={values.chartSummary} /> : <NoSales phase={selected.phase} openAtText={selected.openAtText} />}
                table={firstLoading ? <Skeleton className="h-[184px] md:h-[200px]" /> : hasMinutes ? <MinuteTable points={values.minutes} roundLabel={roundLabel} /> : <NoSales phase={selected.phase} openAtText={selected.openAtText} />}
              />
              <ToggleCard
                titleId="hm-h"
                title="구역별 잔여석"
                sub={
                  <>
                    구역 <span className="xl:hidden">{values.sections.length}곳 · </span>응답의 구역별 남은 좌석 수
                  </>
                }
                chart={firstLoading ? <Skeleton height={190} /> : hasSections ? <SectionGrid sections={values.sections} total={values.sectionsTotal} /> : <NoSections phase={selected.phase} />}
                table={firstLoading ? <Skeleton height={190} /> : hasSections ? <SectionTable sections={values.sections} /> : <NoSections phase={selected.phase} />}
              />
            </div>

            <p className="t-xs muted">
              개인정보와 봇 탐지 정보는 보이지 않습니다. 구역별 판매 대상 좌석 수와 열 묶음은 응답에 없어 남은 좌석만 보입니다. 다른 파트너사와 비교하지 않으며, 확정 숫자는 회차가 끝난 뒤 판매
              요약에서 봅니다.
            </p>
          </>
        )}
      </section>
    </>
  );
}

/* ---------- 머리 ---------- */

function LiveHeader({ productionId, title, review, keep }: { productionId: string; title: string; review: SaleReview; keep?: string }) {
  const home = routes.events();
  return (
    <>
      <div className="col" style={{ gap: 8 }}>
        <nav className="breadcrumb max-lg:hidden" aria-label="위치">
          <Link href={home}>공연 관리</Link>
          <i className="ic ic-chevron-right" aria-hidden="true" />
          <span>{title}</span>
        </nav>
        <Link className="link-more lg:hidden" href={home} style={{ alignSelf: 'flex-start' }}>
          <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
          공연 관리
        </Link>
        <div className="page-head max-md:gap-2">
          <h1>{title}</h1>
          <div className="row wrap" style={{ gap: 6 }}>
            <span className={SALE_REVIEW_BADGE[review]}>{SALE_REVIEW_LABEL[review]}</span>
          </div>
        </div>
      </div>
      <EventTabs eventId={productionId} current="live" keep={keep || undefined} />
    </>
  );
}

function roundHref(productionId: string, keep: string | undefined, eventId: string): string {
  const q = new URLSearchParams(keep ?? '');
  q.set('round', eventId);
  return `${routes.eventTab(productionId, 'live')}?${q.toString()}`;
}

/** '마지막 갱신 n초 전' 표시등. 두 번 잇달아 실패하거나 3분 넘게 지난 값이면 경고다(d5 §6.9) */
function RefreshBadge({ loading, stale, ageSeconds }: { loading: boolean; stale: boolean; ageSeconds: number | null }) {
  if (loading) {
    return (
      <span className="badge badge-outline" role="status">
        <i className="ic ic-refresh" aria-hidden="true" />
        첫 집계를 불러오는 중
      </span>
    );
  }
  if (stale) {
    const longStale = ageSeconds !== null && ageSeconds > LIVE_STALE_AFTER_MS / 1000;
    return (
      <span className="badge badge-warning max-md:whitespace-normal max-md:py-0.5" role="status">
        <i className="ic ic-alert" aria-hidden="true" />
        {longStale ? '마지막 갱신 3분 넘게 전 · 다시 확인하는 중' : '조회가 이어 실패해 다시 확인하는 중'}
      </span>
    );
  }
  if (ageSeconds === null) {
    return (
      <span className="badge badge-outline" role="status">
        <i className="ic ic-refresh" aria-hidden="true" />
        첫 집계를 기다리는 중
      </span>
    );
  }
  return (
    <span className="badge badge-success">
      <i className="ic ic-refresh" aria-hidden="true" />
      마지막 갱신 {ageTextOf(ageSeconds)}
    </span>
  );
}

/* ---------- 안내·오류 ---------- */

function NotApprovedBanner() {
  return (
    <div className="banner banner-info" role="status">
      <i className="ic ic-info" aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">판매 승인 전이라 아직 집계가 없습니다</span>
        이 회차가 승인되고 판매를 시작하면 집계가 보입니다
      </div>
    </div>
  );
}

function LiveBanner({ phase, openAtText, asOfText, productionId }: { phase: SalePhase; openAtText: string; asOfText: string; productionId: string }) {
  const report = routes.eventTab(productionId, 'settlement');
  if (phase === 'before') {
    return (
      <div className="banner banner-info" role="status">
        <i className="ic ic-info" aria-hidden="true" />
        <div className="banner-body">
          <span className="banner-title">아직 오픈 전입니다. 오픈 뒤 첫 집계를 받습니다</span>
          오픈 {openAtText}
          {asOfText === '—' ? '' : ` · 집계 기준 ${asOfText}`}
        </div>
      </div>
    );
  }
  if (phase === 'ended') {
    return (
      <div className="banner banner-info" role="status">
        <i className="ic ic-info" aria-hidden="true" />
        <div className="banner-body">
          <span className="banner-title">판매가 끝났습니다. 확정 숫자는 판매 요약 리포트에서 봅니다</span>
          {asOfText === '—' ? '' : `마지막 집계 기준 ${asOfText} · `}
          <Link className="link" href={report}>
            판매 요약 리포트
          </Link>
        </div>
      </div>
    );
  }
  return (
    <div className="banner banner-info" role="status">
      <i className="ic ic-info" aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">약 1분 지연된 잠정 집계입니다. 확정 숫자는 판매 요약 리포트에서 봅니다</span>
        집계 기준 {asOfText} · 1분마다 갱신합니다 ·{' '}
        <Link className="link" href={report}>
          판매 요약 리포트
        </Link>
      </div>
    </div>
  );
}

function ErrorCard({ message, fetching, onRetry }: { message: string | null; fetching: boolean; onRetry: () => void }) {
  return (
    <section className="card state" role="alert">
      <h3 className="t-md fw-b">실시간 집계를 불러오지 못했습니다</h3>
      <p className="t-sm muted">{message ?? '잠시 뒤 다시 시도해 주세요.'}</p>
      <button className="btn btn-secondary" type="button" onClick={onRetry} disabled={fetching} aria-busy={fetching}>
        <i className="ic ic-refresh" aria-hidden="true" />
        다시 확인
      </button>
    </section>
  );
}

/* ---------- 빈 자리 ---------- */

function NoSales({ phase, openAtText }: { phase: SalePhase; openAtText: string }) {
  const ended = phase === 'ended';
  return (
    <div className="col center h-[184px] md:h-[200px]" style={{ gap: 6, textAlign: 'center' }}>
      <span className="t-sm muted">{ended ? '판매가 끝났습니다' : '아직 판매 기록이 없습니다'}</span>
      <span className="t-xs muted">{ended ? '확정 숫자는 판매 요약 리포트에서 봅니다' : phase === 'before' ? `오픈 ${openAtText}부터 1분마다 쌓입니다` : '1분마다 쌓입니다'}</span>
    </div>
  );
}

function NoSections({ phase }: { phase: SalePhase }) {
  return (
    <div className="col center h-[190px]" style={{ gap: 6, textAlign: 'center' }}>
      <span className="t-sm muted">구역별 잔여석 집계가 없습니다</span>
      <span className="t-xs muted">{phase === 'before' ? '오픈 뒤 첫 집계와 함께 보입니다' : '응답에 구역별 값이 없습니다'}</span>
    </div>
  );
}
