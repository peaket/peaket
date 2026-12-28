'use client';
// SCR-027 [부정 예매 조치] 실제 API 판(openapi getPartnerEventFraudReport, FR-074·POL-046 ⑧, forensic-replay.md §6.7.7).
// 회차를 고르면 끝난 사건(ACTIONED·CLEARED·REVERSED)의 집계를 읽는다. 404 fraud-report-not-ready는 '집계 전',
// 다른 파트너 회차 403은 잠금 카드, 5xx는 다시 불러오기 카드다. 사람 단위 값은 응답에 없다.
// 집계를 시작하기 전인 회차는 묻지 않고 언제부터 볼 수 있는지 알린다.
import { useQuery } from '@tanstack/react-query';
import { fraudReportQuery } from '@/shared/api/queries/events';
import { kstLong } from '@/shared/lib/kst';
import { asyncReadOf, EmptyCard, ErrorCard, LoadingCard } from '@/shared/ui/Async';
import { FRAUD_REPORT_INTRO, FRAUD_REPORT_NOT_READY } from '../../model/fraud-report';
import { fraudReportErrorKind } from '../../model/report-live';
import type { SettlementRound } from '../../model/rounds';
import { FraudAsOfBadge, FraudReportBody } from '../fraud-report-view';
import { StateCard } from '../parts';
import { NotYetCard, SaleNotStartedCard } from './NotYetCard';
import { useRoundChoice } from './use-round-choice';

/** 집계를 시작하기 전인 회차의 자리. 집계를 시작했으면 null */
function fraudNotYetOf({ notStarted, fraudReportFrom }: SettlementRound) {
  if (notStarted) return <SaleNotStartedCard notStarted={notStarted}>부정 예매 조치는 {FRAUD_REPORT_NOT_READY}.</SaleNotStartedCard>;
  return fraudReportFrom === null ? null : <NotYetCard title={FRAUD_REPORT_NOT_READY} when={`${kstLong(fraudReportFrom)}부터 볼 수 있습니다.`} />;
}

export function LiveFraudPanel({ rounds, startRound }: { rounds: readonly SettlementRound[]; startRound?: string }) {
  const [selected, setSelected] = useRoundChoice(rounds, startRound);
  const round = rounds.find((r) => r.eventId === selected);
  const notYet = round ? fraudNotYetOf(round) : null;
  const page = asyncReadOf(useQuery({ ...fraudReportQuery(selected), enabled: round !== undefined && notYet === null }));

  if (!round) return <EmptyCard title="회차가 없습니다">부정 예매 조치 집계를 볼 회차가 아직 없습니다.</EmptyCard>;
  const kind = page.status === 'error' ? fraudReportErrorKind(page.error) : null;
  const report = page.status === 'ready' ? page.data : null;

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="field md:w-[240px] lg:w-[280px]">
          <label className="label" htmlFor="fr-live-round">
            회차
          </label>
          <div className="input-group md:h-10 md:[&>select]:text-sm">
            <select id="fr-live-round" value={selected} onChange={(e) => setSelected(e.target.value)}>
              {rounds.map((r) => (
                <option key={r.eventId} value={r.eventId}>
                  {r.label}
                </option>
              ))}
            </select>
            <i className="ic ic-chevron-down" aria-hidden="true" />
          </div>
        </div>
        {report ? <FraudAsOfBadge asOf={report.asOf} /> : null}
      </div>

      <p className="t-sm muted md:max-w-[720px]">{FRAUD_REPORT_INTRO}</p>

      {notYet}
      {notYet === null && page.status === 'loading' ? <LoadingCard label="부정 예매 조치 집계를 불러오는 중입니다" /> : null}
      {kind === 'not-ready' ? <StateCard icon="ic-clock" title={FRAUD_REPORT_NOT_READY} titleClass="t-lg" /> : null}
      {kind === 'forbidden' ? (
        <StateCard icon="ic-lock" title="이 회차의 집계를 볼 권한이 없습니다" titleClass="t-lg">
          <p className="t-sm muted">소속 파트너만 그 회차의 부정 예매 조치 집계를 볼 수 있습니다.</p>
        </StateCard>
      ) : null}
      {kind === 'not-found' ? <EmptyCard title="회차를 찾을 수 없습니다">판매 승인 전이거나 없는 회차입니다.</EmptyCard> : null}
      {kind === 'error' ? <ErrorCard error={page.error} onRetry={page.reload} fallback="부정 예매 조치 집계를 불러오지 못했습니다" /> : null}

      {report ? <FraudReportBody report={report} round={round.label} /> : null}
    </div>
  );
}
