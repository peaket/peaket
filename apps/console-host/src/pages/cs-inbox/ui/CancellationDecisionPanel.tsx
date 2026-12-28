// SCR-045 취소 뒤 입장 건의 [취소 무효 확정]과 [환급 요청](d5 §7.6 '이상 표시' 행). 둘 다 되돌릴 수 없어 확인 창에서 까닭을 받고 보낸다.
import { useState } from 'react';
import { OUTCOME_UNKNOWN_TEXT, isOutcomeUnknown } from '@/shared/api/write-outcome';
import { approvalsChanged } from '@/shared/api/approvals-query';
import { DECISION_TEXTS, decisionProblemOf, decisionReasonIssue, type CancellationDecision } from '../model/cancellation-decision';
import { type CaseDesk, ops } from '../model/use-case-desk';
import { ActionDialog } from './ActionDialog';

const DECISIONS: readonly CancellationDecision[] = ['VOID', 'REFUND'];

interface CancellationDecisionPanelProps {
  caseId: string;
  canDecide: boolean;
  /** 판정할 수 없는 까닭. 판정할 수 있으면 null */
  blockedText: string | null;
  desk: CaseDesk;
  /** 이미 환급했거나 대상이 없어 판정으로는 끝낼 수 없다고 서버가 답했다 */
  onUndecidable(): void;
}

export function CancellationDecisionPanel({ caseId, canDecide, blockedText, desk, onUndecidable }: CancellationDecisionPanelProps) {
  const [picked, setPicked] = useState<CancellationDecision | null>(null);
  return (
    <section aria-labelledby="h-cancellation-decision" className="col" style={{ gap: 8 }}>
      <h3 className="t-sm fw-b" id="h-cancellation-decision">
        취소 뒤 입장 판정
      </h3>
      <p className="t-sm muted">취소를 접수한 티켓에 입장 기록이 있어 환급을 멈췄습니다. 실제로 입장했으면 취소를 무효로 하고, 입장 기록이 잘못됐으면 환급을 요청합니다.</p>
      {blockedText ? (
        <p className="t-sm muted" role="note">
          {blockedText}
        </p>
      ) : null}
      {canDecide ? (
        <div className="row wrap" style={{ gap: 8, justifyContent: 'flex-end' }}>
          {DECISIONS.map((decision) => (
            <button key={decision} className="btn btn-outline" type="button" onClick={() => setPicked(decision)}>
              {DECISION_TEXTS[decision].action}
            </button>
          ))}
        </div>
      ) : null}
      {picked ? <DecisionDialog caseId={caseId} decision={picked} desk={desk} onUndecidable={onUndecidable} onClose={() => setPicked(null)} /> : null}
    </section>
  );
}

function DecisionDialog({ caseId, decision, desk, onUndecidable, onClose }: { caseId: string; decision: CancellationDecision; desk: CaseDesk; onUndecidable(): void; onClose(): void }) {
  const { client, setNotice, loadDetail, loadList } = desk;
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const texts = DECISION_TEXTS[decision];

  const submit = async () => {
    const issue = decisionReasonIssue(reason);
    setError(issue);
    if (issue) return;
    setBusy(true);
    setNotice(null);
    try {
      const { createOpsCaseCancellationDecision } = await ops();
      await createOpsCaseCancellationDecision(caseId, { decision, reason: reason.trim() });
      onClose();
      await loadDetail();
      setNotice({ tone: 'ok', text: texts.done, ...(decision === 'REFUND' ? { link: { to: '/cs/approvals', label: '승인 업무 목록 열기' } } : {}) });
      if (decision === 'REFUND') void approvalsChanged(client);
      await loadList();
    } catch (e) {
      setBusy(false);
      if (isOutcomeUnknown(e)) {
        // 처리됐으면 다시 읽은 건이 해결이라 이 창도 사라진다. 아니면 쓰던 글을 남긴 채 다시 보낼 수 있다
        setError(OUTCOME_UNKNOWN_TEXT);
        await loadDetail();
        return;
      }
      const problem = decisionProblemOf(e);
      if (!problem.reload && !problem.isUndecidable) {
        setError(problem.text);
        return;
      }
      onClose();
      if (problem.isUndecidable) onUndecidable();
      if (problem.reload) await loadDetail();
      setNotice({ tone: 'bad', text: problem.text });
    }
  };

  return (
    <ActionDialog name="cancellation-decision" title={texts.title} description={texts.effect} submitLabel={texts.action} busy={busy} error={error} onSubmit={() => void submit()} onClose={onClose}>
      <label className="field">
        <span className="label">판정한 까닭(필수, 2,000자까지. 이름·연락처는 적지 않습니다)</span>
        <textarea className="textarea" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={error ? 'true' : undefined} autoComplete="off" />
      </label>
    </ActionDialog>
  );
}
