// SCR-045 굿즈 반품 건의 내용과 [반품 인정]·[거절 확정](ADR-0628). 값과 글은 model/merch-return.ts가 만든다.
import { useId, useState } from 'react';
import { DECISION_EFFECTS, DECISION_LABELS, decisionReasonIssue, type MerchReturnView, type ReturnDecision } from '../model/merch-return';

interface MerchReturnPanelProps {
  view: MerchReturnView;
  /** 열린 건이고 CS 담당자인가 */
  canDecide: boolean;
  busy: boolean;
  onReload(): void;
  onDecide(decision: ReturnDecision, reason: string): void;
}

export function MerchReturnPanel({ view, canDecide, busy, onReload, onDecide }: MerchReturnPanelProps) {
  const [picked, setPicked] = useState<ReturnDecision | null>(null);
  return (
    <section aria-labelledby="h-merch-return" className="col" style={{ gap: 10 }}>
      <h3 className="t-sm fw-b" id="h-merch-return">
        굿즈 반품
      </h3>
      {view.facts === null ? (
        <div className="banner banner-warning" role="alert">
          <div className="banner-body">
            반품 내용을 읽지 못했습니다. 읽은 뒤에 판단할 수 있습니다.{' '}
            <button className="btn btn-outline btn-sm" type="button" onClick={onReload}>
              다시 불러오기
            </button>
          </div>
        </div>
      ) : (
        <dl className="kv">
          {view.facts.map((f) => (
            <div key={f.label} style={{ display: 'contents' }}>
              <dt>{f.label}</dt>
              <dd>{f.value}</dd>
            </div>
          ))}
          {view.rejection ? (
            <>
              <dt>판매자의 거절 사유</dt>
              <dd>{view.rejection.reason}</dd>
              <dt>판매자의 근거</dt>
              <dd style={{ whiteSpace: 'pre-wrap' }}>{view.rejection.evidence}</dd>
            </>
          ) : null}
        </dl>
      )}
      {view.guide ? <p className="t-sm muted">{view.guide}</p> : null}
      {canDecide && view.decisions.length > 0 ? (
        picked ? (
          <DecisionForm key={picked} decision={picked} busy={busy} onCancel={() => setPicked(null)} onDecide={onDecide} />
        ) : (
          <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
            {view.decisions.map((d) => (
              <button key={d} className={d === 'ACCEPT' ? 'btn btn-primary' : 'btn btn-outline'} type="button" disabled={busy} onClick={() => setPicked(d)}>
                {DECISION_LABELS[d]}
              </button>
            ))}
          </div>
        )
      ) : null}
    </section>
  );
}

function DecisionForm({ decision, busy, onCancel, onDecide }: { decision: ReturnDecision; busy: boolean; onCancel(): void; onDecide: MerchReturnPanelProps['onDecide'] }) {
  const [reason, setReason] = useState('');
  const [issue, setIssue] = useState<string | null>(null);
  const issueId = useId();
  const submit = () => {
    const found = decisionReasonIssue(reason);
    setIssue(found);
    if (!found) onDecide(decision, reason.trim());
  };
  return (
    <div className="col" style={{ gap: 8 }} role="group" aria-label={DECISION_LABELS[decision]}>
      <label className="field">
        <span className="field-label">판단한 까닭(필수, 1,000자까지. 구매자에게 보이지 않습니다. 이름·연락처는 적지 않습니다)</span>
        <textarea className="input" rows={3} value={reason} autoFocus autoComplete="off" aria-invalid={issue ? 'true' : undefined} aria-describedby={issue ? issueId : undefined} onChange={(e) => setReason(e.target.value)} />
      </label>
      {issue ? (
        <p className="t-sm" role="alert" id={issueId}>
          {issue}
        </p>
      ) : null}
      <p className="t-sm muted">{DECISION_EFFECTS[decision]}</p>
      <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn btn-outline" type="button" disabled={busy} onClick={onCancel}>
          취소
        </button>
        <button className="btn btn-primary" type="button" disabled={busy} onClick={submit}>
          {DECISION_LABELS[decision]}하기
        </button>
      </div>
    </div>
  );
}
