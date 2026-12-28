// 지표 카드(analytics §8.2 2번·§8.3): 값·목표·같은 규모 기준선·분자와 분모. 목표가 있는 지표를 카드로, 나머지는 표로 보인다.
import type { EventReportMetricsItem, EventReportRuleChecksItem } from '@peaket/api-client/model';
import { conditionText, metricLabel, metricValueText } from '../../../model/report-text';
import { baselineText, sampleText, verdictOf, type Verdict } from '../../../model/report-view';

const FinalBadge = ({ isFinal }: { isFinal: boolean }) => <span className={isFinal ? 'badge badge-success' : 'badge badge-outline'}>{isFinal ? '확정' : '잠정'}</span>;

const TONE: Partial<Record<Verdict, { card: string; text: string; suffix: string }>> = {
  triggered: { card: 'stat is-breached', text: 'slo slo-breached', suffix: ' · 벗어남' },
  borderline: { card: 'stat is-burning', text: 'slo slo-burning', suffix: ' · 경계' },
  clear: { card: 'stat', text: 'slo slo-ok', suffix: ' · 지킴' },
};
const NOT_JUDGED = { card: 'stat', text: 't-xs muted', suffix: '' };

function MetricCard({ metric, verdict }: { metric: EventReportMetricsItem; verdict: Verdict | undefined }) {
  const tone = (verdict && TONE[verdict]) ?? NOT_JUDGED;
  return (
    <div className={tone.card}>
      <span className="row stat-label" style={{ gap: 6 }}>
        {metricLabel(metric.name)}
        <FinalBadge isFinal={metric.final === true} />
      </span>
      <span className="stat-value">{metricValueText(metric.name, metric.value)}</span>
      <span className={tone.text}>{`목표 ${conditionText(metric.name, metric.target)}${tone.suffix}`}</span>
      <span className="stat-meta">{[baselineText(metric), sampleText(metric)].filter(Boolean).join(' · ')}</span>
    </div>
  );
}

function MetricTable({ metrics }: { metrics: readonly EventReportMetricsItem[] }) {
  return (
    <div className="table-wrap table-scroll">
      <table className="table dense">
        <caption className="sr-only">목표가 없는 지표</caption>
        <thead>
          <tr>
            <th scope="col">지표</th>
            <th scope="col">값</th>
            <th scope="col">같은 규모 기준선</th>
            <th scope="col">분자 ÷ 분모</th>
            <th scope="col">상태</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map((metric) => (
            <tr key={metric.name}>
              <th scope="row">{metricLabel(metric.name)}</th>
              <td className="num">{metricValueText(metric.name, metric.value)}</td>
              <td>{baselineText(metric)}</td>
              <td className="num">{sampleText(metric) ?? '—'}</td>
              <td>
                <FinalBadge isFinal={metric.final === true} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface MetricCardsProps {
  metrics: readonly EventReportMetricsItem[];
  checks: readonly EventReportRuleChecksItem[];
}

export function MetricCards({ metrics, checks }: MetricCardsProps) {
  const known = metrics.filter((m) => m.value !== undefined);
  const missing = metrics.filter((m) => m.value === undefined);
  const withGoal = known.filter((m) => conditionText(m.name, m.target) !== null);
  const others = known.filter((m) => !withGoal.includes(m));
  /** 카드의 지표는 회차 전체 값이라, 한 칸만 재는 규칙의 판정을 붙이지 않는다 */
  const verdictOfMetric = (name: string | undefined) => {
    const check = checks.find((c) => c.metric === name && !c.dimension);
    return check && verdictOf(check);
  };
  return (
    <section className="widget" aria-labelledby="rep-metrics">
      <div className="widget-head wrap">
        <h2 className="t-sm fw-b" id="rep-metrics">
          지표
        </h2>
        <span className="t-xs muted">기준선은 같은 규모로 끝난 공연들의 값입니다</span>
      </div>
      <div className="widget-body">
        {known.length === 0 ? <p className="t-sm muted">이 판에는 아직 값이 있는 지표가 없습니다.</p> : null}
        {withGoal.length > 0 ? (
          <div className="dash-metric-cards">
            {withGoal.map((metric) => (
              <MetricCard key={metric.name} metric={metric} verdict={verdictOfMetric(metric.name)} />
            ))}
          </div>
        ) : null}
        {others.length > 0 ? <MetricTable metrics={others} /> : null}
        {missing.length > 0 ? (
          <details className="t-xs muted">
            <summary style={{ cursor: 'pointer' }}>{`아직 값이 없는 지표 ${missing.length}개`}</summary>
            <p style={{ paddingTop: 6 }}>{missing.map((m) => metricLabel(m.name)).join(' · ')}</p>
          </details>
        ) : null}
      </div>
    </section>
  );
}
