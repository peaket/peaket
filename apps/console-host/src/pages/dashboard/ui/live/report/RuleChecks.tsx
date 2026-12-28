// 결정 규칙 판정 표(analytics §6.4·§8.2 1번): 걸림·경계·안 걸림·판정 보류와 까닭. 비율 규칙은 값 옆에 95% 구간을 보인다.
import type { EventReportRuleChecksItem } from '@peaket/api-client/model';
import { Link } from 'react-router';
import { conditionText, metricValueText, ruleLabel } from '../../../model/report-text';
import { byVerdict, deferText, verdictOf, verdictSummary, type Verdict } from '../../../model/report-view';

const VERDICT: Record<Verdict, { text: string; tone: string }> = {
  triggered: { text: '걸림', tone: 'slo slo-breached' },
  borderline: { text: '경계', tone: 'slo slo-burning' },
  clear: { text: '안 걸림', tone: 'slo slo-ok' },
  deferred: { text: '판정 보류', tone: 'slo slo-stale' },
};

function RuleRow({ check }: { check: EventReportRuleChecksItem }) {
  const verdict = verdictOf(check);
  const hasInterval = check.ciLow !== undefined && check.ciHigh !== undefined;
  return (
    <tr>
      <th scope="row">{ruleLabel(check.rule)}</th>
      <td className="num">
        {metricValueText(check.metric, check.value)}
        {hasInterval ? <span className="muted">{` (${metricValueText(check.metric, check.ciLow)}~${metricValueText(check.metric, check.ciHigh)})`}</span> : null}
      </td>
      <td>{conditionText(check.metric, check.threshold) ?? '—'}</td>
      <td>
        <span className={VERDICT[verdict].tone}>{VERDICT[verdict].text}</span>
      </td>
      <td>
        {verdict === 'deferred' ? deferText(check) : null}
        {verdict === 'borderline' ? '우연으로 갈릴 수 있는 차이라 결정 검토를 열지 않습니다' : null}
        {check.decisionId ? (
          <Link className="link-more" to="/dashboard/decisions">
            남긴 결정 보기
          </Link>
        ) : null}
      </td>
    </tr>
  );
}

export function RuleChecks({ checks }: { checks: readonly EventReportRuleChecksItem[] }) {
  return (
    <section className="widget" aria-labelledby="rep-rules">
      <div className="widget-head wrap">
        <h2 className="t-sm fw-b" id="rep-rules">
          결정 규칙 판정
        </h2>
        <span className="t-xs muted">{verdictSummary(checks)}</span>
      </div>
      <div className="widget-body">
        {checks.length === 0 ? (
          <p className="t-sm muted">이 판에는 판정한 규칙이 없습니다.</p>
        ) : (
          <div className="table-wrap table-scroll">
            <table className="table dense">
              <caption className="sr-only">결정 규칙마다의 값과 판정</caption>
              <thead>
                <tr>
                  <th scope="col">규칙</th>
                  <th scope="col">값(95% 구간)</th>
                  <th scope="col">걸리는 기준</th>
                  <th scope="col">판정</th>
                  <th scope="col">까닭·결정</th>
                </tr>
              </thead>
              <tbody>
                {byVerdict(checks).map((check) => (
                  <RuleRow key={check.rule} check={check} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="t-xs muted">
          비율 규칙은 95% 구간으로 판정합니다. 구간 전체가 목표 밖이면 걸림, 구간이 목표 값을 품으면 경계입니다. 경계는 결정 검토를 열지 않고 구간과 함께 보입니다.
        </p>
      </div>
    </section>
  );
}
