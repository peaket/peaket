// SCR-045 지급·대사·KYC 건의 안내와 { 처리 메모 }(d5 §7.6 'operator·commander가 처리하는 정산 건의 화면'). 기록은 진행 중으로 두고, 닫기는 해결로 닫는다.
import { useState } from 'react';
import type { CaseView } from '../model/live';
import { BALANCE_EXPLANATIONS, memoNoteOf, memoOf, needsExplanation, settlementOpsGuideOf } from '../model/settlement-ops';
import type { CasePatch } from '../model/use-case-update';

export function SettlementOpsForm({ c, busy, onPatch }: { c: CaseView; busy: boolean; onPatch(body: CasePatch, done: string): void }) {
  const [memo, setMemo] = useState(() => memoOf(c.kind, c.resultNote));
  const [issue, setIssue] = useState<string | null>(null);
  const hasExplanation = needsExplanation(c.kind);

  const save = (status: 'IN_PROGRESS' | 'RESOLVED', done: string) => {
    const result = memoNoteOf(c.kind, memo);
    setIssue(result.ok ? null : result.text);
    if (result.ok) onPatch({ status, resultNote: result.note }, done);
  };

  return (
    <section aria-labelledby="h-settlement-ops" className="col" style={{ gap: 10 }}>
      <h3 className="t-sm fw-b" id="h-settlement-ops">
        처리
      </h3>
      <p className="t-sm muted">{settlementOpsGuideOf(c.kind)}</p>
      {hasExplanation ? (
        <fieldset className="col" style={{ gap: 6, border: 0, margin: 0, padding: 0 }}>
          <legend className="label">차이의 설명(필수)</legend>
          {BALANCE_EXPLANATIONS.map((explanation) => (
            <label key={explanation} className="check-row t-sm">
              <input className="rd" type="radio" name="balance-explanation" checked={memo.explanation === explanation} onChange={() => setMemo({ ...memo, explanation })} />
              {explanation}
            </label>
          ))}
        </fieldset>
      ) : null}
      <label className="field">
        <span className="label">{hasExplanation ? '원인 메모' : '처리 메모'}(필수, 2,000자까지)</span>
        <textarea className="textarea" rows={4} value={memo.text} onChange={(e) => setMemo({ ...memo, text: e.target.value })} aria-invalid={issue ? 'true' : undefined} autoComplete="off" />
        <span className="hint">감사 기록에 남습니다. 계좌번호는 적지 않습니다.</span>
      </label>
      {issue ? (
        <p className="error-msg" role="alert">
          {issue}
        </p>
      ) : null}
      <div className="row wrap" style={{ gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn btn-outline" type="button" disabled={busy} onClick={() => save('IN_PROGRESS', '처리 기록을 남겼습니다')}>
          {hasExplanation ? '원인을 적어 두기' : '처리 기록 남기기'}
        </button>
        <button className="btn btn-primary" type="button" disabled={busy} onClick={() => save('RESOLVED', '해결로 닫았습니다')}>
          {hasExplanation ? "'설명된 차이'로 적고 닫기" : '처리하고 닫기'}
        </button>
      </div>
    </section>
  );
}
