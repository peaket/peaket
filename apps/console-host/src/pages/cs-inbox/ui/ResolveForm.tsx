// SCR-045 결과 메모와 닫기. 추가 검증 이의 건은 [해결로 닫기] 대신 [이의 인정]·[이의 기각]이다.
import { useState } from 'react';
import { isInquiryLinked } from '../model/inquiry-retention';
import { inquiryKindOf } from '../model/merch-return';
import type { CaseView } from '../model/live';
import type { AppealOutcome } from '../model/use-appeal-decision';
import type { ResultNote } from '../model/use-result-note';

export interface ResolveFormProps {
  c: CaseView;
  resultNote: ResultNote;
  busy: boolean;
  /** 이의를 결정할 수 있는 사람과 상태인가 */
  canDecide: boolean;
  onResolve(general: boolean): void;
  onOpenDecision(outcome: AppealOutcome): void;
}

export function ResolveForm({ c, resultNote, busy, canDecide, onResolve, onOpenDecision }: ResolveFormProps) {
  /** 문의 건을 해결할 때 '계약·분쟁과 관계없는 문의' 확인(1년 보관, ADR-0551) */
  const [general, setGeneral] = useState(false);
  return (
    <>
      {resultNote.noteError ? (
        <div className="banner banner-danger" role="alert" tabIndex={-1} ref={resultNote.summaryRef}>
          <div className="banner-body">
            <span className="banner-title">고칠 것이 있습니다</span>
            <button className="link" type="button" onClick={() => resultNote.noteRef.current?.focus()}>
              {resultNote.noteError}
            </button>
          </div>
        </div>
      ) : null}
      <label className="field">
        <span className="field-label">결과 메모(해결할 때 필수, 2,000자까지)</span>
        <textarea
          className="input"
          id="cs-result-note"
          ref={resultNote.noteRef}
          rows={4}
          value={resultNote.note}
          onChange={(e) => resultNote.setNote(e.target.value)}
          aria-invalid={resultNote.noteError ? 'true' : undefined}
          autoComplete="off"
        />
      </label>
      {c.kind === 'INQUIRY' ? (
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" checked={general} onChange={(e) => setGeneral(e.target.checked)} />
          <span className="t-sm">계약, 환불, 분쟁과 관계없는 문의입니다. 닫힌 뒤 1년 보관하고 지웁니다(확인하지 않으면 유형에 따라 3년이나 5년)</span>
        </label>
      ) : null}
      <div className="row" style={{ gap: 8 }}>
        {c.kind === 'VERIFICATION_APPEAL' ? (
          canDecide ? (
            <>
              <button className="btn btn-primary" type="button" disabled={busy} onClick={() => onOpenDecision('ACCEPTED')}>
                이의 인정
              </button>
              <button className="btn btn-outline" type="button" disabled={busy} onClick={() => onOpenDecision('REJECTED')}>
                이의 기각
              </button>
            </>
          ) : null
        ) : (
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => onResolve(general)}>
            {isInquiryLinked(inquiryKindOf(c)) ? '문의 닫고 해결하기' : '해결로 닫기'}
          </button>
        )}
      </div>
    </>
  );
}
