// SCR-026 미리보기 보드(/events/[id]/live?state=…). 보드 SCR-026-m·t·d·xl을 한 페이지 반응형으로 합쳤다(d5 §6.9, d3 SCR-026, §3.9).
// 휴대폰: 머리 세 줄(제목 · 회차 칩 · 갱신 표시등) · 타일 2열 · 그래프·격자 1열 / 태블릿: 타일 2열 / 데스크톱: 타일 4열 /
// xl 1440: 타일 6열(판매율·대기열 진입 누적을 따로) · 그래프와 격자를 2열로.
// 목업 숫자(model/preview.ts)만 쓰는 배포용 미리보기다. 실제 UUID 공연은 LiveSalesPage가 API로 그린다.
import Link from 'next/link';
import { Skeleton } from '@peaket/ds/Skeleton';
import { requireProduction } from '@/entities/production';
import { routes } from '@/shared/config/routes';
import { LIVE_STATES } from '@/shared/config/states/scr026';
import { readParam, readPreview, type SearchParams } from '@/shared/lib/preview';
import { PreviewStateSwitcher } from '@/shared/ui/PreviewStateSwitcher';
import { EventContextHeader } from '@/widgets/event-context';
import { AS_OF, AS_OF_BEFORE, CHART_SUMMARY, LOBBY_AT, MINUTE_SALES, OPEN_AT, TILES, TILES_XL } from '../model/preview';
import { HeatGrid, HeatLegend, HeatTable } from './HeatGrid';
import { MinuteChart, MinuteTable } from './MinuteChart';
import { TileGroups, TileSkeletons } from './TileGroups';
import { ToggleCard } from './ToggleCard';

/** 회차 칩 주소: 상태·테마·역할을 남기고 round만 바꾼다 */
function roundHref(base: string, sp: SearchParams, round: string): string {
  const q = new URLSearchParams();
  for (const k of ['state', 'theme', 'role'] as const) {
    const v = readParam(sp, k);
    if (v) q.set(k, v);
  }
  q.set('round', round);
  return `${base}?${q.toString()}`;
}

export function PreviewSalesLive({ id, sp }: { id: string; sp: SearchParams }) {
  const pv = readPreview(sp, LIVE_STATES, '기본');
  const production = requireProduction(id);
  const base = routes.eventTab(id, 'live');

  const loading = pv.state === '로딩';
  const before = pv.state === '판매 전';
  const stale = pv.state === '갱신 늦음';
  const live = !loading && !before;

  const roundParam = readParam(sp, 'round');
  const rounds = production.rounds;
  const selected = roundParam === 'all' ? null : (rounds.find((r) => r.id === roundParam) ?? rounds[0] ?? null);
  const roundLabel = selected ? `${selected.startsAt} 회차` : '전체 회차';
  const report = routes.eventTab(id, 'settlement');

  return (
    <>
      <EventContextHeader production={production} current="live" />

      <section className="col" style={{ gap: 16 }} aria-labelledby="live-h">
        <div className="flex flex-col gap-2.5 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-3">
          <div className="flex flex-col gap-2.5 md:flex-row md:flex-wrap md:items-center md:gap-x-4">
            <h2 className="t-lg" id="live-h">
              실시간 판매 현황
            </h2>
            <nav className="row wrap" style={{ gap: 6 }} aria-label="회차 고르기">
              <Link
                className={selected ? 'chip chip-sm' : 'chip chip-sm is-selected'}
                href={roundHref(base, sp, 'all')}
                aria-current={selected ? undefined : 'page'}
                scroll={false}
              >
                전체 회차
              </Link>
              {rounds.map((r) => (
                <Link
                  key={r.id}
                  className={r.id === selected?.id ? 'chip chip-sm is-selected' : 'chip chip-sm'}
                  href={roundHref(base, sp, r.id)}
                  aria-current={r.id === selected?.id ? 'page' : undefined}
                  scroll={false}
                >
                  {r.startsAt}
                </Link>
              ))}
            </nav>
          </div>
          <div className="row wrap" style={{ gap: '6px 10px' }}>
            {!stale && !loading && (
              <span className="badge badge-success">
                <i className="ic ic-refresh" aria-hidden="true" />
                마지막 갱신 12초 전
              </span>
            )}
            {stale && (
              <span className="badge badge-warning max-md:whitespace-normal max-md:py-0.5" role="status">
                <i className="ic ic-alert" aria-hidden="true" />
                마지막 갱신 3분 넘게 전 · 다시 확인하는 중
              </span>
            )}
            <span className="badge badge-outline">잠정</span>
          </div>
        </div>

        {!loading && (
          <div className="banner banner-info" role="status">
            <i className="ic ic-info" aria-hidden="true" />
            <div className="banner-body">
              <span className="banner-title">약 1분 지연된 잠정 집계입니다. 확정 숫자는 판매 요약 리포트에서 봅니다</span>
              {before ? (
                <>
                  집계 기준 {AS_OF_BEFORE} · 오픈 전입니다(오픈 {OPEN_AT} · 로비 {LOBBY_AT})
                </>
              ) : (
                <>
                  집계 기준 {AS_OF} · 1분마다 갱신합니다 ·{' '}
                  <Link className="link" href={report}>
                    판매 요약 리포트
                  </Link>
                </>
              )}
            </div>
          </div>
        )}

        {loading ? <TileSkeletons /> : <TileGroups tiles={TILES[before ? 'before' : 'live']} tilesXl={TILES_XL[before ? 'before' : 'live']} stale={stale} asOf={AS_OF} />}

        <div className="flex flex-col gap-4 xl:grid xl:grid-cols-2 xl:items-start xl:gap-5">
          <ToggleCard
            titleId="ch-h"
            title="분당 판매"
            sub={
              <>
                <span className="xl:hidden">{roundLabel} · </span>오픈 20:00 KST부터 1분 단위 판매 매수 · 최근 180분까지
              </>
            }
            chart={live ? <MinuteChart points={MINUTE_SALES} summary={CHART_SUMMARY} /> : loading ? <SkeletonChart /> : <NoSales />}
            table={live ? <MinuteTable points={MINUTE_SALES} roundLabel={roundLabel} /> : loading ? <SkeletonChart /> : <NoSales />}
          />
          <ToggleCard
            titleId="hm-h"
            title="구역별 잔여석"
            sub={
              <>
                구역<span className="xl:hidden"> 6곳</span> × 열 묶음(무대 쪽부터 3열씩) · 칸 숫자는 남은 좌석 수
              </>
            }
            chart={loading ? <SkeletonHeat /> : <HeatGrid before={before} />}
            table={loading ? <SkeletonHeat /> : <HeatTable before={before} />}
          >
            <HeatLegend />
          </ToggleCard>
        </div>

        <p className="t-xs muted">
          개인정보와 봇 탐지 정보는 보이지 않습니다. 판매 5건 [가정] 미만 칸은 합쳐 보이고, 다른 파트너사와 비교하지 않습니다. 확정 숫자는 회차가 끝난 뒤 판매 요약에서 봅니다.
        </p>
      </section>

      <PreviewStateSwitcher path={base} states={LIVE_STATES} current={pv.state} keep={{ ...pv.keep, round: roundParam }} />
    </>
  );
}

function SkeletonChart() {
  return <Skeleton className="h-[184px] md:h-[200px]" />;
}

function SkeletonHeat() {
  return <Skeleton height={190} />;
}

function NoSales() {
  return (
    <div className="col center h-[184px] md:h-[200px]" style={{ gap: 6, textAlign: 'center' }}>
      <span className="t-sm muted">아직 판매 기록이 없습니다</span>
      <span className="t-xs muted">오픈 {OPEN_AT}부터 1분마다 쌓입니다</span>
    </div>
  );
}
