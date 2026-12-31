// SCR-048 판매 정책 규칙. 원문 대신 문장으로 보이고, 읽지 못하는 규칙은 그렇다고만 적는다.
import { salePolicyTexts } from '../model/sale-policy-text';
import type { SaleReviewDetail } from '../model/sale-review';

export function SalePolicyRules({ detail }: { detail: SaleReviewDetail }) {
  const rules = salePolicyTexts(detail);
  if (rules.length === 0) return <p className="t-sm muted">파트너가 정한 판매 정책 규칙이 없습니다.</p>;
  return (
    <ol className="col t-sm" style={{ gap: 12, margin: 0, paddingLeft: 20 }} aria-label="판매 정책 규칙">
      {rules.map((rule, i) => (
        <li key={i}>
          {rule === null ? (
            '이 화면이 읽지 못하는 규칙입니다'
          ) : (
            <span className="col" style={{ gap: 2 }}>
              <strong>{rule.name}</strong>
              <span className="t-xs muted">
                적용 회차: {rule.rounds}
                {rule.period === null ? null : ` · 적용 기간: ${rule.period}`}
              </span>
              {rule.sentences.map((sentence) => (
                <span key={sentence}>{sentence}</span>
              ))}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}
