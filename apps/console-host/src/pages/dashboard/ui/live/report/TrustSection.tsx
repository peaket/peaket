// 신뢰(analytics §8.2 8번, ADR-0726): 판매 시작 시간대에 단계마다 목표를 지켰는지와, 그 회차 때문에 고객센터에 열린 일.
import type { EventReport, EventReportStageTarget } from '@peaket/api-client/model';
import { kindLabel } from '@/entities/cs-case/kind-label';
import { journeyLabel } from '@/shared/config/journeys';
import { countText, percentText, targetText } from '../../../model/report-sections';
import { SectionFrame } from './SectionFrame';

function TargetRow({ row }: { row: EventReportStageTarget }) {
  const isMissed = row.budgetUsed !== undefined && row.budgetUsed > 1;
  return (
    <tr>
      <th scope="row">{journeyLabel(row.journey)}</th>
      <td className="num">{countText(row.requestCount)}</td>
      <td className="num">{countText(row.failedCount)}</td>
      <td className="num">{row.target === undefined ? '—' : targetText(row.target)}</td>
      <td className="num">
        {row.budgetUsed === undefined ? '—' : <span className={isMissed ? 'slo slo-breached' : 'slo slo-ok'}>{`${percentText(row.budgetUsed)}${isMissed ? ' · 목표를 놓침' : ''}`}</span>}
      </td>
    </tr>
  );
}

function StageTargets({ targets }: { targets: readonly EventReportStageTarget[] }) {
  if (targets.length === 0) return <p className="t-sm muted">이 회차의 단계별 기록이 없습니다.</p>;
  return (
    <div className="table-wrap table-scroll">
      <table className="table dense">
        <caption className="sr-only">단계별 목표와 실패</caption>
        <thead>
          <tr>
            <th scope="col">단계</th>
            <th scope="col">요청</th>
            <th scope="col">실패</th>
            <th scope="col">목표</th>
            <th scope="col">허용한 실패를 쓴 몫</th>
          </tr>
        </thead>
        <tbody>
          {targets.map((row) => (
            <TargetRow key={row.journey} row={row} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function csCasesText(cases: EventReport['csCases']): string {
  if (cases === undefined) return '아직 셀 수 없습니다';
  if (cases.length === 0) return '이 회차로 열린 일이 없습니다';
  const total = cases.reduce((sum, c) => sum + c.count, 0);
  return `${countText(total)}건 · ${cases.map((c) => `${kindLabel(c.kind)} ${countText(c.count)}`).join(' · ')}`;
}

export function TrustSection({ report }: { report: EventReport }) {
  return (
    <SectionFrame id="rep-trust" title="신뢰" hint="단계마다 목표를 지켰고, 고객센터에 얼마나 물었는가">
      <StageTargets targets={report.stageTargets ?? []} />
      <p className="t-xs muted">판매 시작 10분 전부터 60분 뒤까지 서비스 전체의 요청입니다. 같은 때 열린 다른 회차의 요청도 들어 있습니다.</p>
      <p className="t-sm">{`고객센터에 열린 일: ${csCasesText(report.csCases)}`}</p>
      <p className="t-xs muted">예매를 고르지 않은 문의처럼 회차를 모르는 일은 세지 않습니다.</p>
    </SectionFrame>
  );
}
