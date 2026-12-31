// 공정(analytics §8.2 7번, FR-049, C-10): 놓친 봇 추정, 사후 라벨, 새 판정 규칙 시험, 추가 검증 이의, 부정 예매 조치 집계.
import type { EventReport } from '@peaket/api-client/model';
import { countText, percentText } from '../../../model/report-sections';
import { SectionFrame } from './SectionFrame';

function Row({ label, children }: { label: string; children: string }) {
  return (
    <div className="row between wrap" style={{ gap: '4px 12px' }}>
      <dt className="muted">{label}</dt>
      <dd className="num">{children}</dd>
    </div>
  );
}

function missedBotText(bot: NonNullable<EventReport['botReview']>): string {
  if (bot.targetCount === undefined) return '표본 검토가 아직 없습니다';
  const reviewed = `표본 ${countText(bot.reviewedCount ?? 0)}/${countText(bot.targetCount)}건 확인`;
  if (bot.missedBotRate === undefined || bot.ci95Low === undefined || bot.ci95High === undefined) return `아직 추정할 수 없습니다 · ${reviewed}`;
  return `${percentText(bot.missedBotRate)} (95% 구간 ${percentText(bot.ci95Low)}~${percentText(bot.ci95High)}) · ${reviewed}`;
}

export function FairnessSection({ report }: { report: EventReport }) {
  const { botReview: bot = {}, appeals, fraudActions: fraud } = report;
  return (
    <SectionFrame id="rep-fair" title="공정" hint="봇이 얼마나 샀고, 사람을 잘못 막았는가">
      <dl className="col t-sm" style={{ gap: 8 }}>
        <Row label="놓친 봇의 비율(추정)">{missedBotText(bot)}</Row>
        <Row label="판매 뒤 봇으로 확인된 접속">{bot.postLabelBotSessions === undefined ? '아직 셀 수 없습니다' : countText(bot.postLabelBotSessions)}</Row>
        <Row label="새 판정 규칙이 다르게 본 접속">{bot.shadowComparedSessions === undefined ? '이 회차에는 시험하지 않았습니다' : `${countText(bot.shadowDisagreedSessions ?? 0)} ÷ ${countText(bot.shadowComparedSessions)}`}</Row>
        <Row label="추가 검증 이의">{appeals ? `접수 ${countText(appeals.openedCount ?? 0)} · 결론 ${countText(appeals.decidedCount ?? 0)} · 인정 ${countText(appeals.upheldCount ?? 0)}` : '아직 셀 수 없습니다'}</Row>
        <Row label="부정 예매 조치">{fraud ? `사건 ${countText(fraud.caseCount ?? 0)} · 조치한 표 ${countText(fraud.actionedTickets ?? 0)} · 소명 인정 ${countText(fraud.appealAcceptedAccounts ?? 0)} ÷ ${countText(fraud.appealRequestedAccounts ?? 0)}` : '아직 집계가 없습니다'}</Row>
      </dl>
      <p className="t-xs muted">표본은 고객지원 담당자가 봇 표본 검토 화면에서 확인합니다. 확인이 늘면 추정의 폭이 좁아집니다.</p>
    </SectionFrame>
  );
}
