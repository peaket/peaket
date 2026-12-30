'use client';
// SCR-027 [판매 요약] 실제 API 판(openapi getPartnerEventReport, FR-068·POL-040, d5 §6.10).
// 회차를 고르면 R3 뒤 확정 집계(gold.partner_sales_gold)를 읽는다. R3 전 404는 '확정 전', 다른 파트너 회차 403은 잠금 카드,
// 그 밖의 실패는 다시 불러오기 카드다. 끝나지 않은 회차는 확정한 숫자가 있을 수 없어 묻지 않고 언제 확정하는지 알린다. 집계의 본문은 SummaryReport가 그린다.
import { useQuery } from '@tanstack/react-query';
import { salesReportQuery } from '@/shared/api/queries/events';
import { kstLong } from '@/shared/lib/kst';
import { BoxOfficeShare } from '@/widgets/box-office-share';
import { asyncReadOf, EmptyCard, ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { summaryReportErrorKind, summaryView } from '../../model/report-live';
import type { SettlementRound } from '../../model/rounds';
import { StateCard } from '../parts';
import { NotYetCard, SaleNotStartedCard } from './NotYetCard';
import { SummaryReport } from './SummaryReport';
import { useRoundChoice } from './use-round-choice';

/** 끝나지 않은 회차의 자리 */
function SummaryNotYet({ round, endsAt }: { round: SettlementRound; endsAt: string }) {
  const settledWhen = `${kstLong(endsAt)}에 회차가 끝나고, 다음 영업일 오전 10시에 숫자를 확정합니다.`;
  if (round.notStarted) return <SaleNotStartedCard notStarted={round.notStarted}>판매 요약은 회차가 끝난 뒤에 봅니다. {settledWhen}</SaleNotStartedCard>;
  return (
    <NotYetCard title="확정 전입니다" when={settledWhen}>
      입장 기록 마감이 그보다 늦으면 마감한 뒤에 확정합니다. 판매 중의 숫자는 [판매 현황]에서 봅니다.
    </NotYetCard>
  );
}

export function LiveSummaryPanel({ rounds, startRound }: { rounds: readonly SettlementRound[]; startRound?: string }) {
  const [selected, setSelected] = useRoundChoice(rounds, startRound);
  const round = rounds.find((r) => r.eventId === selected);
  const page = asyncReadOf(useQuery({ ...salesReportQuery(selected), enabled: round?.endsAt === null }));

  if (!round) return <EmptyCard title="회차가 없습니다">판매 요약을 볼 회차가 아직 없습니다.</EmptyCard>;
  const kind = page.status === 'error' ? summaryReportErrorKind(page.error) : null;
  const view = page.status === 'ready' && page.data ? summaryView(page.data) : null;

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="field md:w-[240px] lg:w-[280px]">
          <label className="label" htmlFor="sum-live-round">
            회차
          </label>
          <div className="input-group md:h-10 md:[&>select]:text-sm">
            <select id="sum-live-round" value={selected} onChange={(e) => setSelected(e.target.value)}>
              {rounds.map((r) => (
                <option key={r.eventId} value={r.eventId}>
                  {r.label}
                </option>
              ))}
            </select>
            <i className="ic ic-chevron-down" aria-hidden="true" />
          </div>
        </div>
        {view ? (
          <span className="badge badge-lg badge-success max-md:self-start">
            <i className="ic ic-check-circle" aria-hidden="true" />
            확정 집계
          </span>
        ) : null}
      </div>

      {round.endsAt === null ? null : <SummaryNotYet round={round} endsAt={round.endsAt} />}
      {round.endsAt === null && page.status === 'loading' ? <LoadingCard label="판매 요약을 불러오는 중입니다" /> : null}
      {kind === 'not-ready' ? (
        <StateCard icon="ic-clock" title="확정 전입니다" titleClass="t-lg">
          <p className="t-sm muted md:max-w-[560px] lg:max-w-[600px]">
            판매 요약은 회차가 끝난 다음 영업일에 숫자를 확정한 뒤 올라옵니다. 판매량, 매진 시각, 등급별 판매·매출, 환불 집계와 PEAKET의 권고 문장(있을 때)을
            보여 드립니다.
          </p>
          <p className="t-xs muted md:max-w-[560px] lg:max-w-[600px]">판매 5건 [가정] 미만 칸은 옆 칸과 합쳐 보이고, 개인정보와 봇 정보, 다른 파트너와의 비교는 넣지 않습니다.</p>
        </StateCard>
      ) : null}
      {kind === 'forbidden' ? (
        <StateCard icon="ic-lock" title="이 회차를 볼 권한이 없습니다" titleClass="t-lg">
          <p className="t-sm muted">소속 파트너만 그 회차의 판매 요약을 볼 수 있습니다.</p>
        </StateCard>
      ) : null}
      {kind === 'not-found' ? <EmptyCard title="회차를 찾을 수 없습니다">판매 승인 전이거나 없는 회차입니다.</EmptyCard> : null}
      {kind === 'error' ? <ErrorCard error={page.error} onRetry={page.reload} fallback="판매 요약을 불러오지 못했습니다" /> : null}

      {view ? <SummaryReport view={view} roundLabel={round.label} /> : null}
      {view ? <BoxOfficeShare eventId={round.eventId} /> : null}
    </div>
  );
}
