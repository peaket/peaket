// SCR-046 부정 예매 조치의 대상 계정. 체크를 끄면 이번 승인에서 뺀다(F-04-15, ADR-0173 결정 2). 내부 ID 대신 '계정 1·2…'로 보인다.
import { appealOutcomeLabel, summaryTargets, type FraudSummary } from '../model/fraud-summary';
import type { FraudDecision } from '../model/use-fraud-decision';

export function FraudTargets({ summary, decision }: { summary: FraudSummary; decision: FraudDecision }) {
  const { excluded, toggleTarget, targetsFixed, busy } = decision;
  return (
    <section className="col" id="fa-tg" style={{ gap: 8 }} aria-labelledby="fa-tg-h">
      <h2 className="t-sm fw-b" id="fa-tg-h">대상 {summary.accountCount}계정 · 표 {summary.ticketCount}장</h2>
      <ul className="col" style={{ gap: 6 }} aria-label="대상 계정">
        {summaryTargets(summary).map((t) => {
          const out = excluded.includes(t.label);
          const line = (
            <span>
              {t.label} · 표 {t.ticketIds.length}장 · 소명 {appealOutcomeLabel(t.appealOutcome)}
              {t.holderTicketIds.length > 0 ? ` · 받은 사람이 가진 표 ${t.holderTicketIds.length}장` : ''}
              {out ? ' · 뺌' : ''}
            </span>
          );
          return (
            <li key={t.accountId} style={out ? { opacity: 0.55 } : undefined}>
              {!targetsFixed ? (
                <label className="check-row t-sm">
                  <input
                    className="cb"
                    type="checkbox"
                    checked={!out}
                    disabled={busy}
                    onChange={(e) => toggleTarget(t.label, e.target.checked)}
                  />
                  {line}
                </label>
              ) : (
                <span className="t-sm">{line}</span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="t-xs muted">뺀 계정·표는 이 요청에서 반려한 것으로 보고, 그 계정에 다른 열린 조치 요청이 없으면 양도 잠금이 풀립니다</p>
    </section>
  );
}
