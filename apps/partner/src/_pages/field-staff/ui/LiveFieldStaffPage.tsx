'use client';
// SCR-037 실제 공연(소문자 UUID)·?state= 없음 경로. 목업 공연(evt-…)과 ?state= 보드는 FieldStaffPage가 그대로 그린다.
// 공연 상세에서 실제 회차(eventId UUID)를 받아 회차를 고르고, [스태프]는 그 회차의 명단·초대(identity-svc),
// [현장 운영]은 그 회차의 gate-status·flags(ticket-svc)를 부른다. 목업 회차 ID(perf-…)는 쓰지 않는다.
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { kstStamp } from '@/shared/lib/kst';
import { SALE_REVIEW_BADGE, SALE_REVIEW_LABEL, type SaleReview } from '@/shared/lib/sale-review';
import { getPartnerProduction, type PartnerProductionOverview } from '@/shared/api/partner-live';
import { problemMessage } from '@/shared/api/problem';
import { routes } from '@/shared/config/routes';
import { EventTabs } from '@/widgets/event-context';
import { defaultOpsRoundOf, kstTimeOf, opsRoundsOf, type OpsRound } from '../model/ops-view';
import { EntryPolicyLive } from './EntryPolicyLive';
import { LiveOpsPanel } from './LiveOpsPanel';
import { LiveStaffPanel } from './LiveStaffPanel';
import { SubTabs } from './SubTabs';

type DetailState =
  | { kind: 'loading' }
  | { kind: 'ready'; title: string; saleReview: string; isPublic: boolean; rounds: OpsRound[] }
  | { kind: 'error'; message: string; notFound: boolean };

export interface LiveFieldStaffPageProps {
  productionId: string;
  round: string | null;
  keep?: string;
}

export function LiveFieldStaffPage({ productionId, round, keep }: LiveFieldStaffPageProps) {
  const [detail, setDetail] = useState<DetailState>({ kind: 'loading' });
  const [reload, setReload] = useState(0);
  const [picked, setPicked] = useState<string | null>(round);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    const controller = new AbortController();
    setDetail({ kind: 'loading' });
    void getPartnerProduction(productionId, controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return;
        const next = readyDetailOf(value);
        setDetail(next);
        // 주소에 회차가 없으면 지금 입장 창 안인 회차(없으면 다음·마지막)를 한 번만 골라 둔다
        setPicked((prev) => prev ?? defaultOpsRoundOf(next.rounds, Date.now())?.eventId ?? null);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setDetail({
          kind: 'error',
          message: problemMessage(error, '공연 정보를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.'),
          notFound: typeof error === 'object' && error !== null && (error as { status?: unknown }).status === 404,
        });
      },
    );
    return () => controller.abort();
  }, [productionId, reload]);

  useEffect(() => {
    const tick = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => setPicked(round), [round]);

  if (detail.kind === 'loading') {
    return (
      <section className="card state" role="status" aria-live="polite">
        <h2 className="t-lg">공연 정보를 불러오는 중입니다…</h2>
        <p className="t-sm muted">회차를 고르면 그 회차의 현장 운영 값을 읽습니다.</p>
      </section>
    );
  }

  if (detail.kind === 'error') {
    return (
      <section className="card state" role="alert">
        <h2 className="t-lg">{detail.notFound ? '공연을 찾을 수 없습니다' : '공연 정보를 불러오지 못했습니다'}</h2>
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

  const rounds = detail.rounds;
  const selected = rounds.find((r) => r.eventId === picked) ?? defaultOpsRoundOf(rounds, nowMs) ?? rounds[0] ?? null;
  if (selected === null) {
    return (
      <>
        <LiveHeader productionId={productionId} title={detail.title} saleReview={detail.saleReview} keep={keep} />
        <section className="card state">
          <h2 className="t-lg">회차가 없습니다</h2>
          <p className="t-sm muted">현장 운영은 회차별로 봅니다. 회차를 등록한 뒤 다시 열어 주세요.</p>
        </section>
      </>
    );
  }

  /** 보던 화면을 둔 채 회차를 다시 읽는다 */
  async function rereadRounds(): Promise<readonly OpsRound[] | null> {
    try {
      const next = readyDetailOf(await getPartnerProduction(productionId));
      setDetail(next);
      return next.rounds;
    } catch {
      return null;
    }
  }

  function pickRound(eventId: string): void {
    setPicked(eventId);
    const q = new URLSearchParams(keep ?? '');
    q.set('round', eventId);
    router.replace(`${pathname}?${q.toString()}`, { scroll: false });
  }

  return (
    <>
      <LiveHeader productionId={productionId} title={detail.title} saleReview={detail.saleReview} keep={keep} />

      <section className="col" style={{ gap: 16 }} aria-labelledby="gs-h">
        <div className="row between wrap max-md:flex-col max-md:items-stretch md:items-end" style={{ gap: 12 }}>
          <div className="col" style={{ gap: 4 }}>
            <h2 className="t-lg" id="gs-h">
              현장 스태프·현장 운영
            </h2>
            <span className="t-sm muted">{headLineOf(selected, nowMs)}</span>
            <EntryPolicyLive key={selected.eventId} round={selected} isPublic={detail.isPublic} nowMs={nowMs} reread={rereadRounds} />
          </div>
          <div className="field md:w-[232px] lg:w-[260px]">
            <label className="label" htmlFor="gs-round">
              회차
            </label>
            <div className="input-group md:h-10 md:[&_select]:text-sm">
              <select id="gs-round" value={selected.eventId} onChange={(e) => pickRound(e.target.value)}>
                {rounds.map((r) => (
                  <option key={r.eventId} value={r.eventId}>
                    {r.startsAtText}
                  </option>
                ))}
              </select>
              <i className="ic ic-chevron-down" aria-hidden="true" />
            </div>
          </div>
        </div>

        <SubTabs
          key={selected.eventId}
          initial="ops"
          staff={<LiveStaffPanel eventId={selected.eventId} />}
          ops={<LiveOpsPanel eventId={selected.eventId} round={selected} />}
        />
      </section>
    </>
  );
}

function readyDetailOf(value: PartnerProductionOverview): DetailState & { kind: 'ready' } {
  return { kind: 'ready', title: value.title, saleReview: value.saleReview, isPublic: value.hasApprovalHistory, rounds: opsRoundsOf(value.events) };
}

/* ---------- 머리 ---------- */

function LiveHeader({ productionId, title, saleReview, keep }: { productionId: string; title: string; saleReview: string; keep?: string }) {
  const badge = SALE_REVIEW_BADGE[saleReview as SaleReview] ?? 'badge';
  const label = SALE_REVIEW_LABEL[saleReview as SaleReview] ?? saleReview;
  return (
    <>
      <div className="col" style={{ gap: 8 }}>
        <nav className="breadcrumb max-lg:hidden" aria-label="위치">
          <Link href={routes.events()}>공연 관리</Link>
          <i className="ic ic-chevron-right" aria-hidden="true" />
          <span>{title}</span>
        </nav>
        <Link className="link-more lg:hidden" href={routes.events()} style={{ alignSelf: 'flex-start' }}>
          <i className="ic ic-chevron-left ic-16" aria-hidden="true" />
          공연 관리
        </Link>
        <div className="page-head max-md:gap-2">
          <h1>{title}</h1>
          <div className="row wrap" style={{ gap: 6 }}>
            <span className={badge}>{label}</span>
          </div>
        </div>
      </div>
      <EventTabs eventId={productionId} current="staff" keep={keep || undefined} />
    </>
  );
}

/** 회차 줄: 입장 전·입장 중·마감 뒤를 일정으로 가르고, 응답에 없는 스태프 권한 시각은 적지 않는다 */
function headLineOf(round: OpsRound, nowMs: number): string {
  const closes = round.entryClosedAt === null ? null : Date.parse(round.entryClosedAt);
  if (closes !== null && Number.isFinite(closes) && closes <= nowMs) {
    return `공연 종료 · 입장 기록 마감 ${kstTimeOf(round.entryClosedAt) ?? '시각 원천 없음'}`;
  }
  const opens = round.entryOpensAt === null ? null : Date.parse(round.entryOpensAt);
  const phase = opens === null || !Number.isFinite(opens) ? '입장 일정 원천 없음' : nowMs < opens ? '입장 전' : '입장 중';
  const entryOpens = round.entryOpensAt === null ? '원천 없음' : kstStamp(round.entryOpensAt);
  return `${phase} · 입장 시작 ${entryOpens} · 공연 시작 ${kstTimeOf(round.startsAt) ?? '원천 없음'}`;
}
