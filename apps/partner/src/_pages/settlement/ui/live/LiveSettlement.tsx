'use client';
// SCR-027 정산·명단의 실제 공연 화면(d5 §6.10). 공연을 한 번 읽어 머리·공연 탭·하위 탭 다섯을 그린다. 시안 공연과 ?state=는 SettlementPage가 그린다.
// 하위 탭의 자료는 그 탭을 열었을 때 그 탭의 부품이 읽는다. 예매자 명단은 볼 때마다 접근 기록이 남으므로 미리 읽지 않는다.
import { useState } from 'react';
import type { PartnerProductionOverview } from '@/shared/api/partner-live';
import { isNotFound, problemMessage } from '@/shared/api/problem';
import { saleReviewOf } from '@/shared/lib/sale-review';
import { useNowMs } from '@/shared/lib/use-now-ms';
import { LoadingCard } from '@/shared/ui/Async';
import { EventContextHeader, EventNotFound, useProductionDetail } from '@/widgets/event-context';
import { type SettlementRound, settlementRoundsOf, startRoundOf } from '../../model/rounds';
import { type SubTab, SubTabs } from '../client';
import { SettlementSection } from '../parts';
import { LiveExportLogPanel } from './ExportLogLive';
import { LiveFraudPanel } from './FraudLive';
import { LiveRosterPanel } from './RosterLive';
import { LiveSettlePanel } from './SettleLive';
import { LiveSummaryPanel } from './SummaryLive';

/** 열어 둔 화면이 오픈·종료 시각을 지난 것을 알아채는 간격 */
const ROUND_CHECK_MS = 30_000;

export interface LiveSettlementProps {
  productionId: string;
  /** 주소의 ?round= 값 그대로 */
  round?: string;
}

export function LiveSettlement({ productionId, round }: LiveSettlementProps) {
  const production = useProductionDetail(productionId);

  if (production.status === 'loading') return <LoadingCard label="공연 정보를 불러오는 중입니다" />;
  if (production.status === 'error') return isNotFound(production.error) ? <EventNotFound /> : <LoadFailed error={production.error} onRetry={production.reload} />;
  return <SettlementTabs detail={production.data} round={round} />;
}

function SettlementTabs({ detail, round }: { detail: PartnerProductionOverview; round?: string }) {
  const nowMs = useNowMs(ROUND_CHECK_MS);
  const rounds = settlementRoundsOf(detail, nowMs);
  return (
    <>
      <EventContextHeader production={{ id: detail.productionId, name: detail.title, review: saleReviewOf(detail) }} current="settlement" />
      <SettlementSection>
        {/* 이 화면에서 ?round=가 바뀌면 새로 연 것처럼 [정산서]에서 그 회차로 시작한다. 열려 있던 명단이 고르지 않은 회차로 읽히지 않는다 */}
        <SettlementPanels key={round} detail={detail} rounds={rounds} startRound={startRoundOf(rounds, round)} />
      </SettlementSection>
    </>
  );
}

function SettlementPanels({ detail, rounds, startRound }: { detail: PartnerProductionOverview; rounds: readonly SettlementRound[]; startRound: string | undefined }) {
  const [tab, setTab] = useState<SubTab>('settle');
  /** [공연 결과]의 단추로 열면 보던 회차로 연다. 탭을 직접 누르면 처음 회차다 */
  const [fraudRound, setFraudRound] = useState<string>();
  const openTab = (next: SubTab) => {
    setFraudRound(undefined);
    setTab(next);
  };
  const openFraud = (eventId: string) => {
    setFraudRound(eventId);
    setTab('fraud');
  };
  return (
    <SubTabs
      initial="settle"
      value={tab}
      onChange={openTab}
      panels={{
        settle: <LiveSettlePanel rounds={rounds} startRound={startRound} />,
        summary: <LiveSummaryPanel productionId={detail.productionId} rounds={rounds} startRound={startRound} onOpenFraud={openFraud} />,
        roster: <LiveRosterPanel productionId={detail.productionId} eventName={detail.title} rounds={rounds} startRound={startRound} />,
        log: <LiveExportLogPanel eventName={detail.title} rounds={rounds} startRound={startRound} />,
        fraud: <LiveFraudPanel rounds={rounds} startRound={fraudRound ?? startRound} />,
      }}
    />
  );
}

function LoadFailed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <section className="card state" role="alert">
      <h1 className="t-lg">공연 정보를 불러오지 못했습니다</h1>
      <p className="t-sm muted">{problemMessage(error, '잠시 뒤 다시 시도해 주세요.')}</p>
      <button className="btn btn-outline" type="button" onClick={onRetry}>
        다시 시도
      </button>
    </section>
  );
}
