'use client';
// SCR-027 [공연 결과] 실제 API 판(openapi getPartnerEventReport, FR-068·POL-040, d5 §6.10, ADR-0667·0705).
// 판매를 시작한 다음 영업일부터 오픈 결과, 회차가 끝난 다음 영업일부터 최종 결과를 보인다. 최종 결과에는 오픈 결과의 내용이 모두 있다.
// 나올 수 없는 때에는 묻지 않고 언제부터인지 알린다. 404 sales-report-not-ready는 '아직 없음', 403은 잠금 카드, 그 밖의 실패는 다시 불러오기 카드다.
import { useQuery } from '@tanstack/react-query';
import type { PartnerSalesReport } from '@/shared/api/partner-live';
import { salesReportQuery } from '@/shared/api/queries/events';
import { kstLong } from '@/shared/lib/kst';
import { BoxOfficeShare } from '@/widgets/box-office-share';
import { asyncReadOf, EmptyCard, ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { isFinalEdition } from '../../model/event-result';
import { kstDateTimeText, summaryReportErrorKind, summaryView } from '../../model/report-live';
import type { SettlementRound } from '../../model/rounds';
import { StateCard } from '../parts';
import { NotYetCard, SaleNotStartedCard } from './NotYetCard';
import { DemandAndStages } from './result/DemandAndStages';
import { PaceSection } from './result/PaceSection';
import { RecommendationSection } from './result/RecommendationSection';
import { SummaryReport } from './SummaryReport';
import { useRoundChoice } from './use-round-choice';

/** 판매를 시작했고 결과가 나올 수 있는 때인가. 취소된 회차는 늘 묻는다 */
const canAsk = (round: SettlementRound): boolean => round.notStarted === null && round.resultFrom === null;

const WHEN_FINAL = '회차가 끝난 다음 영업일 오전 10시부터는 환불까지 확정한 최종 결과로 바뀝니다.';

/** 결과가 나올 수 없는 때의 자리 */
function ResultNotYet({ round }: { round: SettlementRound }) {
  if (round.notStarted) return <SaleNotStartedCard notStarted={round.notStarted}>공연 결과는 판매를 시작한 다음 영업일 오전 10시부터 봅니다. {WHEN_FINAL}</SaleNotStartedCard>;
  return (
    <NotYetCard title="아직 공연 결과가 없습니다" when={`빠르면 ${kstLong(round.resultFrom)}에 오픈 결과를 엽니다.`}>
      주말과 공휴일이면 다음 영업일에 엽니다. {WHEN_FINAL} 판매 중의 숫자는 [판매 현황]에서 봅니다.
    </NotYetCard>
  );
}

function EditionBadge({ report }: { report: PartnerSalesReport }) {
  const closedAt = kstDateTimeText(report.closedAt);
  return (
    <div className="row wrap" style={{ gap: 8 }}>
      <span className="t-md fw-b">{isFinalEdition(report) ? '최종 결과' : '오픈 결과'}</span>
      <span className="badge badge-lg badge-success">
        <i className="ic ic-check-circle" aria-hidden="true" />
        {closedAt ? `확정 ${closedAt}` : '확정'}
      </span>
    </div>
  );
}

interface ResultProps {
  report: PartnerSalesReport;
  round: SettlementRound;
  productionId: string;
  onOpenFraud: LiveSummaryPanelProps['onOpenFraud'];
}

function Result({ report, round, productionId, onOpenFraud }: ResultProps) {
  const isFinal = isFinalEdition(report);
  return (
    <>
      {isFinal ? <SummaryReport view={summaryView(report)} roundLabel={round.label} /> : <p className="t-sm muted">{WHEN_FINAL}</p>}
      <DemandAndStages report={report} />
      <PaceSection key={round.eventId} eventId={round.eventId} productionId={productionId} tierPace={report.tierPace ?? []} soldOutAt={report.soldOutAt} />
      <RecommendationSection eventId={round.eventId} recommendations={report.partnerRecommendations ?? []} />
      <BoxOfficeShare eventId={round.eventId} />
      {onOpenFraud ? (
        <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => onOpenFraud(round.eventId)}>
          부정 예매 조치 보기
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </button>
      ) : null}
    </>
  );
}

export interface LiveSummaryPanelProps {
  rounds: readonly SettlementRound[];
  productionId: string;
  startRound?: string;
  /** [부정 예매 조치] 탭을 그 회차로 연다. 없으면 단추를 그리지 않는다 */
  onOpenFraud?: (eventId: string) => void;
}

export function LiveSummaryPanel({ rounds, productionId, startRound, onOpenFraud }: LiveSummaryPanelProps) {
  const [selected, setSelected] = useRoundChoice(rounds, startRound);
  const round = rounds.find((r) => r.eventId === selected);
  const page = asyncReadOf(useQuery({ ...salesReportQuery(selected), enabled: round !== undefined && canAsk(round) }));

  if (!round) return <EmptyCard title="회차가 없습니다">공연 결과를 볼 회차가 아직 없습니다.</EmptyCard>;
  const kind = page.status === 'error' ? summaryReportErrorKind(page.error) : null;
  const report = page.status === 'ready' ? page.data : null;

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
        {report ? <EditionBadge report={report} /> : null}
      </div>

      {canAsk(round) ? null : <ResultNotYet round={round} />}
      {canAsk(round) && page.status === 'loading' ? <LoadingCard label="공연 결과를 불러오는 중입니다" /> : null}
      {kind === 'not-ready' ? (
        <StateCard icon="ic-clock" title="숫자를 확인하고 있습니다" titleClass="t-lg">
          <p className="t-sm muted md:max-w-[560px] lg:max-w-[600px]">
            확인이 끝나면 여기에 보입니다. 오픈 결과는 판매를 시작한 다음 영업일 오전 10시부터 엽니다. {WHEN_FINAL}
          </p>
        </StateCard>
      ) : null}
      {kind === 'forbidden' ? (
        <StateCard icon="ic-lock" title="이 회차를 볼 권한이 없습니다" titleClass="t-lg">
          <p className="t-sm muted">소속 파트너만 그 회차의 공연 결과를 볼 수 있습니다.</p>
        </StateCard>
      ) : null}
      {kind === 'not-found' ? <EmptyCard title="회차를 찾을 수 없습니다">판매 승인 전이거나 없는 회차입니다.</EmptyCard> : null}
      {kind === 'error' ? <ErrorCard error={page.error} onRetry={page.reload} fallback="공연 결과를 불러오지 못했습니다" /> : null}

      {report ? <Result report={report} round={round} productionId={productionId} onOpenFraud={onOpenFraud} /> : null}
    </div>
  );
}
