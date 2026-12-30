// 데이터 품질(analytics §8.2 10번)과 지난 결정의 확인 줄(11번). 확인 결과를 정하는 일은 결정 기록 목록에서 한다.
import type { EventReport, EventReportDecisionChecksItem } from '@peaket/api-client/model';
import { Link } from 'react-router';
import { RESULT_CLASS, RESULT_TEXT } from '../../../model/decision-text';
import { differencesOf } from '../../../model/report-sections';
import { conditionText, metricLabel, metricValueText } from '../../../model/report-text';

function PastDecision({ check }: { check: EventReportDecisionChecksItem }) {
  const goal = conditionText(check.metric, check.target) ?? check.target ?? '—';
  const result = check.suggestedResult ?? 'INCONCLUSIVE';
  return (
    <li className="row between wrap" style={{ gap: '4px 12px' }}>
      <span>{`${metricLabel(check.metric)} · 기대 ${goal} · 이번 ${metricValueText(check.metric, check.observed)}`}</span>
      <span className={RESULT_CLASS[result]}>{RESULT_TEXT[result]}</span>
    </li>
  );
}

export function ReportQuality({ quality, decisionChecks = [] }: Pick<EventReport, 'quality' | 'decisionChecks'>) {
  const isOk = quality?.coverageOk === true;
  return (
    <section className="widget" aria-labelledby="rep-quality">
      <div className="widget-head wrap">
        <h2 className="t-sm fw-b" id="rep-quality">
          데이터 품질·지난 결정
        </h2>
        <div className="actions">
          <span className={isOk ? 'slo slo-ok' : 'slo slo-burning'}>{isOk ? '품질 검사 통과' : '품질 검사에 걸림'}</span>
        </div>
      </div>
      <div className="widget-body">
        <p className="t-sm">
          {isOk ? '빠진 자료 없이 집계했습니다.' : '일부 자료가 빠졌거나 검사에 걸렸습니다. 영향을 받는 지표는 판정을 보류합니다.'}
          {quality?.coverageDetail ? <span className="muted">{` ${quality.coverageDetail}`}</span> : null}
        </p>
        {(quality?.notes ?? []).map((note) => (
          <p key={note} className="t-xs muted">
            {note}
          </p>
        ))}
        <h3 className="eyebrow">실시간 숫자·정산서와의 차이</h3>
        <dl className="dash-rows t-sm">
          {differencesOf(quality).map(({ label, text, isSame }) => (
            <div key={label} className="row between" style={{ gap: 8 }}>
              <dt className="muted">{label}</dt>
              <dd className={isSame ? 'num' : 'num fw-b'}>{text}</dd>
            </div>
          ))}
        </dl>
        <h3 className="eyebrow">지난 결정의 확인 줄</h3>
        {decisionChecks.length === 0 ? (
          <p className="t-sm muted">이 판과 견줄, 확인을 기다리는 결정이 없습니다.</p>
        ) : (
          <>
            <ul className="col t-sm" style={{ gap: 6 }}>
              {decisionChecks.map((check) => (
                <PastDecision key={check.decisionId} check={check} />
              ))}
            </ul>
            <p className="t-xs muted">
              달성·미달은 시스템의 제안입니다. 총괄 책임자가 <Link to="/dashboard/decisions?status=AWAITING_CHECK">결정 기록 목록</Link>에서 확인 결과를 정합니다.
            </p>
          </>
        )}
      </div>
    </section>
  );
}
