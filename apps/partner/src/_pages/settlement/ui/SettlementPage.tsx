// SCR-027 정산 리포트·명단(/events/[id]/settlement). 보드 SCR-027-m·t·d를 한 페이지 반응형으로 합쳤다(d5 §6.10, §3.9).
// 하위 탭 다섯(정산서 · 공연 결과 · 예매자 명단 · 다운로드 이력 · 부정 예매 조치)은 한 페이지 안의 탭이다. ?state=가 처음 고른 탭과 그 탭의 모양을 정하고,
// 다른 탭은 각자의 기본 모양으로 그린다. 예매자 명단·다운로드 이력은 파트너 관리자만 본다(실무자는 잠금 카드).
// 부정 예매 조치는 관리자·실무자 모두 같은 집계를 본다(d5 §6.10, POL-046 ⑧. 보드에 없는 탭이라 d5 그림이 시각 기준이다).
// 실제 공연(소문자 UUID, ?state= 없음)은 live/LiveSettlement가 서버 값으로 그린다. 아래는 시안 공연과 ?state= 시안이다.
import { getProduction, requireProduction } from '@/entities/production';
import { routes } from '@/shared/config/routes';
import { SETTLEMENT_MEMBER_STATES, SETTLEMENT_STATES, type SettlementState } from '@/shared/config/states/scr027';
import { readParam, readPreview, type RouteProps } from '@/shared/lib/preview';
import { PreviewStateSwitcher } from '@/shared/ui/PreviewStateSwitcher';
import { EventContextHeader } from '@/widgets/event-context';
import { FALLBACK_ROUNDS } from '../model/settlement';
import { SubTabs, type SubTab } from './client';
import { FraudTab, type FraudVariant } from './FraudTab';
import { LiveExportLogPanel } from './live/ExportLogLive';
import { LiveFraudPanel } from './live/FraudLive';
import { LiveSettlement } from './live/LiveSettlement';
import { LiveSummaryPanel } from './live/SummaryLive';
import { SettlementSection } from './parts';
import { LogTab, RosterTab, type LogVariant, type RosterVariant } from './RosterTab';
import { SettleTab, type SettleVariant } from './SettleTab';
import { SummaryTab } from './SummaryTab';
import { LiveRosterPanel } from './live/RosterLive';

const SETTLE: readonly SettlementState[] = ['정산', 'KYC 예고', '이의 제기 대화상자', '이의 기간 끝', '재통지(조정)', '재통지(기각)'];
const SUMMARY: readonly SettlementState[] = ['공연 결과', '공연 결과 확정 전'];
const ROSTER: readonly SettlementState[] = ['예매자 명단', '다운로드 대화상자', '사유 없음 오류', '내려받는 중', '명단 실무자 보기', '보유 기간 끝'];
const FRAUD: readonly SettlementState[] = ['부정 예매 집계', '부정 예매 집계 전', '부정 예매 끝난 사건 없음'];

function tabOf(s: SettlementState): SubTab {
  if (SETTLE.includes(s)) return 'settle';
  if (SUMMARY.includes(s)) return 'summary';
  if (ROSTER.includes(s)) return 'roster';
  if (FRAUD.includes(s)) return 'fraud';
  return 'log';
}

export default async function SettlementPage({ params, searchParams }: RouteProps<{ id: string }>) {
  const { id } = await params;
  const sp = await searchParams;
  const pv = readPreview(sp, SETTLEMENT_STATES, '정산');
  const live = readParam(sp, 'state') === undefined;
  // 시안에 없는 공연은 실제 공연이다. 꼴이 틀린 ID는 공연 레이아웃(EventLayout)이 먼저 닫는다
  if (live && !getProduction(id)) return <LiveSettlement productionId={id} round={readParam(sp, 'round')} />;
  const production = requireProduction(id);
  const s = pv.state;
  const tab = tabOf(s);
  const isMember = pv.isMember || SETTLEMENT_MEMBER_STATES.includes(s);
  const rounds = production.rounds.length > 0 ? production.rounds.map((r) => r.startsAt) : FALLBACK_ROUNDS;
  const liveRounds = production.rounds.map((r) => ({ eventId: r.id, label: r.startsAt, notStarted: null, endsAt: null, resultFrom: null, fraudReportFrom: null }));

  const settleV: SettleVariant = tab === 'settle' ? (s as SettleVariant) : '정산';
  const rosterV: RosterVariant = isMember ? '실무자' : tab === 'roster' ? (s as RosterVariant) : '예매자 명단';
  const logV: LogVariant = isMember ? '실무자' : s === '다운로드 이력 없음' ? '다운로드 이력 없음' : '다운로드 이력';
  const fraudV: FraudVariant = tab === 'fraud' ? (s as FraudVariant) : '부정 예매 집계';

  return (
    <>
      <EventContextHeader production={production} current="settlement" />

      <SettlementSection>
        <SubTabs
          initial={tab}
          panels={{
            settle: <SettleTab v={settleV} isMember={isMember} rounds={rounds} {...(live ? { liveRounds } : {})} />,
            summary: live ? <LiveSummaryPanel rounds={liveRounds} productionId={production.id} /> : <SummaryTab pending={s === '공연 결과 확정 전'} rounds={rounds} eventId={id} />,
            roster: live ? <LiveRosterPanel productionId={null} eventName={production.name} rounds={liveRounds} /> : <RosterTab v={rosterV} rounds={rounds} />,
            log: live ? <LiveExportLogPanel eventName={production.name} rounds={liveRounds} /> : <LogTab v={logV} productionName={production.name} />,
            fraud: live ? <LiveFraudPanel rounds={liveRounds} /> : <FraudTab v={fraudV} rounds={rounds} />,
          }}
        />
      </SettlementSection>

      <PreviewStateSwitcher path={routes.eventTab(id, 'settlement')} states={SETTLEMENT_STATES} current={s} keep={pv.keep} />
    </>
  );
}
