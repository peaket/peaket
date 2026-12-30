// 판매 곡선·좌석 경합·결제·환불(analytics §8.2 3·5·6·9번, F-04-25).
import { TimeSeriesChart } from '@peaket/ds/TimeSeriesChart';
import type { EventReport, EventReportShare } from '@peaket/api-client/model';
import { countText, curveChartOf, minuteLabel, nameLabel, percentText, wonText } from '../../../model/report-sections';
import { NumberTable, SectionFrame } from './SectionFrame';

const shareRows = (shares: readonly EventReportShare[]) => shares.map((s) => [nameLabel(s.name), countText(s.count), s.share === undefined ? '—' : percentText(s.share)]);

function SalesCurve({ tiers }: { tiers: NonNullable<EventReport['salesCurve']> }) {
  const chart = curveChartOf(tiers);
  return (
    <SectionFrame id="rep-curve" title="등급별 판매" hint="오픈 뒤 60분까지">
      <TimeSeriesChart
        framed={false}
        title="등급마다 팔린 비율"
        labels={chart.labels}
        series={chart.series}
        unit="%"
        labelHeader="판매 시작 기준"
        summary={`등급마다 누적 판매율. ${tiers.map((t) => `${t.tierName ?? t.tier} ${t.soldOutMinute === undefined ? '매진되지 않음' : `${t.soldOutMinute}분에 매진`}`).join(', ')}`}
        state={chart.series.length === 0 ? 'empty' : 'ready'}
        emptyText="오픈 뒤 60분 안에 팔린 좌석이 없습니다"
      />
      <p className="t-sm">{tiers.map((t) => `${t.tierName ?? t.tier} ${t.soldOutMinute === undefined ? '매진되지 않음' : `${minuteLabel(t.soldOutMinute)}에 매진`}`).join(' · ')}</p>
      <p className="t-xs muted">같은 규모 공연과의 비교는 아래 지표의 오픈 60분 뒤 판매율과 매진 소요 시간에서 봅니다.</p>
    </SectionFrame>
  );
}

function Contention({ rows, assignments }: { rows: NonNullable<EventReport['seatContention']>; assignments: readonly EventReportShare[] }) {
  return (
    <SectionFrame id="rep-contention" title="좌석 경합" hint="고른 좌석을 다른 사람이 먼저 잡은 비율">
      {rows.length === 0 ? (
        <p className="t-sm muted">좌석 잡기 기록이 없어 셀 수 없습니다.</p>
      ) : (
        <NumberTable
          caption="등급과 시간마다의 좌석 경합"
          head={['등급', '오픈 뒤', '시도', '먼저 잡힌 좌석', '비율']}
          rows={rows.map((r) => [
            r.tierName ?? (r.tier || '등급을 정하지 못함'),
            r.minuteFrom >= 60 ? '60분 뒤' : `${r.minuteFrom}~${r.minuteFrom + 9}분`,
            countText(r.attempts),
            countText(r.conflicts),
            r.attempts > 0 ? percentText(r.conflicts / r.attempts) : '—',
          ])}
        />
      )}
      {assignments.length > 0 ? (
        <>
          <h3 className="eyebrow">자동 배정 결과</h3>
          <NumberTable caption="자동 배정 결과" head={['결과', '수', '비율']} rows={shareRows(assignments)} />
        </>
      ) : null}
    </SectionFrame>
  );
}

function Payments({ providers, failures }: { providers: NonNullable<EventReport['paymentProviders']>; failures: readonly EventReportShare[] }) {
  return (
    <SectionFrame id="rep-payment" title="결제">
      {providers.length === 0 ? <p className="t-sm muted">결제 기록이 없습니다.</p> : null}
      {providers.length > 0 ? (
        <NumberTable
          caption="결제사마다의 결과"
          head={['결제사', '승인율', '승인 ÷ 시도', '응답 시간(100건 중 99건)']}
          rows={providers.map((p) => [nameLabel(p.pg), p.approvalRate === undefined ? '—' : percentText(p.approvalRate), `${countText(p.approvedCount ?? 0)} ÷ ${countText(p.attemptCount ?? 0)}`, p.p99Ms === undefined ? '5초 넘음' : `${p.p99Ms / 1_000}초 안`])}
        />
      ) : null}
      <h3 className="eyebrow">실패한 까닭</h3>
      {failures.length === 0 ? <p className="t-sm muted">결제 실패가 없습니다.</p> : <NumberTable caption="결제 실패의 까닭" head={['까닭', '수', '비율']} rows={shareRows(failures)} />}
    </SectionFrame>
  );
}

function Refunds({ refunds }: { refunds: NonNullable<EventReport['refunds']> }) {
  return (
    <SectionFrame id="rep-refund" title="환불과 비용">
      {refunds.length === 0 ? <p className="t-sm muted">환불이 없습니다.</p> : <NumberTable caption="환불 경로마다의 수와 금액" head={['경로', '건수', '금액']} rows={refunds.map((r) => [nameLabel(r.route), countText(r.count), wonText(r.amount)])} />}
      <p className="t-xs muted">공연에 든 비용은 클라우드 청구 자료를 아직 받지 않아 셀 수 없습니다.</p>
    </SectionFrame>
  );
}

export function SaleSections({ report }: { report: EventReport }) {
  return (
    <>
      <SalesCurve tiers={report.salesCurve ?? []} />
      <Contention rows={report.seatContention ?? []} assignments={report.autoAssignments ?? []} />
      <Payments providers={report.paymentProviders ?? []} failures={report.paymentFailures ?? []} />
      <Refunds refunds={report.refunds ?? []} />
    </>
  );
}
