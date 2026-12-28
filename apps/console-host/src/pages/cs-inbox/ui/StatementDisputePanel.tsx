// SCR-045 정산 이의 건의 정산서·이의와 [이의 기각]·[이의 인정 → 수기 조정 요청](d5 §7.6 '[우·정산 이의]', settlement §4.2·§4.3).
// 기각하면 서버가 이 건을 닫는다. 인정은 commander가 조정을 승인할 때 끝나고, 그때까지 건은 열려 있다.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { EventName } from '@/features/event-picker';
import { approvalsChanged } from '@/shared/api/approvals-query';
import { useSendOnce } from '@/shared/api/send-once';
import { OUTCOME_UNKNOWN_TEXT, isOutcomeUnknown } from '@/shared/api/write-outcome';
import { adjustmentApprovalsQuery } from '../model/case-queries';
import { kstText } from '../model/live';
import { LEAD_ONLY_TEXT, adjustmentDraftOf, adjustmentEffectText, dismissalIssue, disputeProblemOf, type StatementDisputeView } from '../model/statement-dispute';
import { type CaseDesk, ops } from '../model/use-case-desk';
import { ActionDialog } from './ActionDialog';
import { ReloadBanner } from './ReloadBanner';

interface StatementDisputePanelProps {
  /** 읽지 못했으면 null */
  dispute: StatementDisputeView | null;
  role: string;
  /** 휴대폰이 아니고 아직 해결하지 않은 건인가 */
  isEditable: boolean;
  desk: CaseDesk;
  onReload(): void;
}

export function StatementDisputePanel({ dispute, role, isEditable, desk, onReload }: StatementDisputePanelProps) {
  return (
    <section aria-labelledby="h-statement-dispute" className="col" style={{ gap: 10 }}>
      <h3 className="t-sm fw-b" id="h-statement-dispute">
        정산서와 이의
      </h3>
      {dispute ? (
        <>
          <DisputeFacts dispute={dispute} />
          {isEditable && dispute.isOpen ? <DisputeActions dispute={dispute} role={role} desk={desk} /> : null}
          {dispute.resultText ? (
            <p className="t-sm" role="status">
              {dispute.resultText} {isEditable ? '확인한 내용을 결과 메모에 적고 건을 닫아 주세요.' : null}
            </p>
          ) : null}
        </>
      ) : (
        <ReloadBanner text="정산서와 이의 내용을 불러오지 못했습니다. 읽은 뒤에 처리할 수 있습니다." onReload={onReload} />
      )}
    </section>
  );
}

function DisputeFacts({ dispute }: { dispute: StatementDisputeView }) {
  return (
    <>
      <dl className="kv">
        <dt>정산서</dt>
        <dd>
          {dispute.kindLabel} · {dispute.statusLabel}
        </dd>
        <dt>{dispute.periodText ? '정산 기간' : '회차'}</dt>
        <dd>{dispute.periodText ?? (dispute.eventId ? <EventName eventId={dispute.eventId} /> : '—')}</dd>
        {dispute.amounts.map((a) => (
          <div key={a.label} style={{ display: 'contents' }}>
            <dt>{a.label}</dt>
            <dd>{a.value}</dd>
          </div>
        ))}
        <dt>지급액</dt>
        <dd className="fw-b">{dispute.payout}</dd>
        <dt>이의 기한</dt>
        <dd>{kstText(dispute.dueAt)}</dd>
      </dl>
      <dl className="kv">
        <dt>이의 사유</dt>
        <dd>{dispute.reasonLabel}</dd>
        <dt>낸 때</dt>
        <dd>{kstText(dispute.disputedAt)}</dd>
      </dl>
      <p className="t-sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {dispute.detail ?? '파트너가 설명을 적지 않았습니다.'}
      </p>
    </>
  );
}

type DisputeAction = 'dismiss' | 'adjust';

function DisputeActions({ dispute, role, desk }: { dispute: StatementDisputeView; role: string; desk: CaseDesk }) {
  const [picked, setPicked] = useState<DisputeAction | null>(null);
  const isLead = role === 'cs_lead';
  const adjustments = useQuery({ ...adjustmentApprovalsQuery, enabled: isLead });
  const waiting = adjustments.data?.items?.find((a) => a.kind === 'SETTLEMENT_ADJUSTMENT' && a.targetRef === dispute.statementId);
  // operator·commander에게는 상세가 누가 처리하는지를 따로 알린다
  if (role !== 'cs_agent' && !isLead) return null;
  if (waiting) {
    return (
      <div className="banner banner-info" role="status">
        <div className="banner-body">
          수기 조정이 commander의 승인을 기다리고 있습니다. 승인되면 정산서가 바뀌고, 반려되면 다시 판단할 수 있습니다. <Link to={`/cs/approvals/${waiting.approvalId}`}>승인 업무 열기</Link>
        </div>
      </div>
    );
  }
  return (
    <>
      {isLead ? null : (
        <p className="t-sm muted" role="note" id="dispute-lead-only">
          {LEAD_ONLY_TEXT}
        </p>
      )}
      {adjustments.isLoadingError ? <p className="t-sm muted">이미 요청한 조정이 있는지 확인하지 못했습니다. 있으면 서버가 새 요청을 받지 않습니다.</p> : null}
      <div className="row wrap" style={{ gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn btn-outline" type="button" disabled={!isLead || adjustments.isLoading} aria-disabled={!isLead || undefined} aria-describedby={isLead ? undefined : 'dispute-lead-only'} onClick={() => setPicked('dismiss')}>
          이의 기각
        </button>
        <button className="btn btn-primary" type="button" disabled={!isLead || adjustments.isLoading} aria-disabled={!isLead || undefined} aria-describedby={isLead ? undefined : 'dispute-lead-only'} onClick={() => setPicked('adjust')}>
          이의 인정 → 수기 조정 요청
        </button>
      </div>
      {picked === 'dismiss' ? <DismissDialog dispute={dispute} desk={desk} onClose={() => setPicked(null)} /> : null}
      {picked === 'adjust' ? <AdjustDialog dispute={dispute} desk={desk} onClose={() => setPicked(null)} /> : null}
    </>
  );
}

interface DismissDialogProps {
  dispute: StatementDisputeView;
  desk: CaseDesk;
  onClose(): void;
}
type AdjustDialogProps = DismissDialogProps;

/** 창의 보내기 하나. 이미 끝난 이의면 창을 닫고 알리고, 그 밖의 실패는 쓰던 글과 함께 창 안에 남긴다 */
function useDisputeSend({ desk, onClose }: Pick<DismissDialogProps, 'desk' | 'onClose'>) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (write: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    desk.setNotice(null);
    try {
      await write();
      await desk.loadList();
    } catch (e) {
      setBusy(false);
      if (isOutcomeUnknown(e)) {
        setError(OUTCOME_UNKNOWN_TEXT);
        await desk.loadDetail();
        return;
      }
      const problem = disputeProblemOf(e);
      if (!problem.reload) {
        setError(problem.text);
        return;
      }
      onClose();
      await desk.loadDetail();
      desk.setNotice({ tone: 'bad', text: problem.text });
    }
  };
  return { error, setError, busy, send };
}

function DismissDialog({ dispute, desk, onClose }: DismissDialogProps) {
  const [reason, setReason] = useState('');
  const { error, setError, busy, send } = useDisputeSend({ desk, onClose });
  const submit = () => {
    const issue = dismissalIssue(reason);
    setError(issue);
    if (issue) return;
    void send(async () => {
      const { createOpsSettlementDisputeDismissal } = await ops();
      await createOpsSettlementDisputeDismissal(dispute.statementId, { reason: reason.trim() });
      onClose();
      await desk.loadDetail();
      desk.setNotice({ tone: 'ok', text: '이의를 기각하고 파트너에게 다시 알렸습니다.' });
    });
  };
  return (
    <ActionDialog
      name="dispute-dismissal"
      title="이의를 기각할까요?"
      description="정산서는 그대로 두고 파트너에게 다시 알립니다. 파트너는 1영업일 안에 다시 이의를 낼 수 있습니다. 이 건은 해결로 닫히고 되돌릴 수 없습니다."
      submitLabel="기각"
      busy={busy}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      <label className="field">
        <span className="label">기각하는 까닭(필수, 2,000자까지. 팬 개인정보는 적지 않습니다)</span>
        <textarea className="textarea" rows={4} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={error ? 'true' : undefined} autoComplete="off" />
      </label>
    </ActionDialog>
  );
}

function AdjustDialog({ dispute, desk, onClose }: AdjustDialogProps) {
  const [amount, setAmount] = useState('');
  const [evidenceNote, setEvidenceNote] = useState('');
  const sendOnce = useSendOnce();
  const { error, setError, busy, send } = useDisputeSend({ desk, onClose });
  const submit = () => {
    const draft = adjustmentDraftOf({ amount, evidenceNote }, dispute.reason);
    setError(draft.ok ? null : draft.text);
    if (!draft.ok) return;
    const body = { amount: draft.amount, reasonCode: dispute.reason, disputeId: dispute.disputeId, ...(draft.evidenceNote ? { evidenceNote: draft.evidenceNote } : {}) };
    void send(async () => {
      const { createOpsSettlementAdjustment } = await ops();
      const { data } = await sendOnce([dispute.statementId, body], (key) => createOpsSettlementAdjustment(dispute.statementId, body, { headers: { 'Idempotency-Key': key } }));
      onClose();
      await approvalsChanged(desk.client);
      desk.setNotice({ tone: 'ok', text: '수기 조정을 요청했습니다. commander가 승인하면 정산서가 바뀌고 파트너에게 다시 알립니다.', link: { to: data.approvalId ? `/cs/approvals/${data.approvalId}` : '/cs/approvals', label: '승인 업무 열기' } });
    });
  };
  const effect = adjustmentEffectText(amount);
  return (
    <ActionDialog
      name="dispute-adjustment"
      title="이의를 인정하고 수기 조정을 요청합니다"
      description="요청하면 승인 업무가 되고 commander가 승인해야 정산서가 바뀝니다. 그때까지 이 건은 열려 있습니다."
      submitLabel="조정 요청"
      busy={busy}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      <dl className="kv">
        <dt>사유</dt>
        <dd>{dispute.reasonLabel}</dd>
        <dt>지금 지급액</dt>
        <dd>{dispute.payout}</dd>
      </dl>
      <label className="field">
        <span className="label">조정 금액(원, 지급을 줄이면 앞에 −)</span>
        <input className="input" inputMode="text" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="예: 120000 또는 -35000" autoComplete="off" />
        <span className="hint" aria-live="polite">
          {effect ?? '+는 지급 늘림, −는 줄임입니다'}
        </span>
      </label>
      <label className="field">
        <span className="label">근거 메모({dispute.reason === 'OTHER' ? '필수' : '선택'}, 2,000자까지. 팬 개인정보는 적지 않습니다)</span>
        <textarea className="textarea" rows={4} value={evidenceNote} onChange={(e) => setEvidenceNote(e.target.value)} autoComplete="off" />
      </label>
    </ActionDialog>
  );
}
