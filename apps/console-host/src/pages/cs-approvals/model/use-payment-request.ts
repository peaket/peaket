// SCR-046 결제 도구 2·3: 환불 재전송·원장 정리 요청(P-T80, R-T55, ADR-0477 결정 2). 두 도구가 초안 하나를 나눠 쓴다.
// 같은 초안을 다시 보내면 같은 Idempotency-Key를 쓴다(submissionKeyOf).
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { approvalsChanged } from '@/shared/api/approvals-query';
import { failureOf } from '@/shared/api/ops-read';
import { OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import { problemOf } from './decision-failure';
import { paymentToolDraftKey, paymentToolDraftOf, paymentToolProblemOf, type PaymentToolDraft } from './payment-tools';
import { submissionKeyOf, type SubmissionKey } from './settlement-adjustment';
import type { DeskNotice } from './use-approval-desk';

const ops = () => import('@peaket/api-client/endpoints/ops');
const UNCERTAIN_TEXT = '요청은 접수됐을 수 있습니다. 목록을 새로 고쳐 확인해 주세요.';

export type PaymentRequestTool = 'refund' | 'correction';
/** 입력 칸에 적힌 글 그대로. 보낼 값은 paymentToolDraftOf가 만든다 */
export type PaymentRequestInput = Record<keyof PaymentToolDraft, string>;

const EMPTY_INPUT: PaymentRequestInput = { domain: 'TICKET', targetId: '', orderId: '', cancellationId: '', attempt: '0', amount: '', reason: '' };

const TOOLS: Record<PaymentRequestTool, { kind: string; doneText: string }> = {
  refund: { kind: 'PAYMENT_REFUND_RESEND', doneText: '환불 재전송 요청을 만들었습니다. commander가 승인하면 기존 재시도가 같은 취소 ID로 다시 보냅니다.' },
  correction: { kind: 'PAYMENT_LEDGER_CORRECTION', doneText: '원장 정리 요청을 만들었습니다. commander가 승인하면 결제사 확인 뒤 원장을 한 번 보정합니다.' },
};

/** 만들어진 승인 업무의 ID. 답이 그 종류의 승인 업무 모양이 아니면 null이다 */
function acceptedApprovalId(raw: unknown, kind: string): string | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.approvalId !== 'string' || !r.approvalId || r.kind !== kind || r.status !== 'PENDING_APPROVAL') return null;
  return r.approvalId;
}

export function usePaymentRequest() {
  const client = useQueryClient();
  const [input, setInput] = useState(EMPTY_INPUT);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<DeskNotice | null>(null);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [submission, setSubmission] = useState<SubmissionKey | null>(null);
  /** 초안의 세대. 보낸 뒤 초안이 바뀌었는지 가른다(IR-02) */
  const submitGeneration = useRef(0);
  /** 보내는 중이거나, 이미 만들었거나, 만들었는지 모르는 초안은 다시 보내지 않는다 */
  const locked = busy || uncertain || createdId !== null;

  const changeDraft = (field: keyof PaymentRequestInput, value: string): void => {
    submitGeneration.current += 1;
    setInput((old) => ({ ...old, [field]: value }));
    setNotice(null);
    setFieldError(null);
    setUncertain(false);
    setCreatedId(null);
  };

  const submit = async (tool: PaymentRequestTool): Promise<void> => {
    if (locked) return;
    const parsed = paymentToolDraftOf(input);
    if (!parsed.ok) {
      setFieldError(parsed.text);
      return;
    }
    const { ok: _ok, ...body } = parsed;
    const draftKey = paymentToolDraftKey(body);
    const key = submissionKeyOf(submission, draftKey, () => crypto.randomUUID());
    const generation = submitGeneration.current;
    setSubmission({ draftKey, key });
    setBusy(true);
    setFieldError(null);
    setNotice(null);
    try {
      const { createOpsPaymentRefundResend, createOpsPaymentLedgerCorrection } = await ops();
      const options = { headers: { 'Idempotency-Key': key } };
      const out = tool === 'refund' ? await createOpsPaymentRefundResend(body, options) : await createOpsPaymentLedgerCorrection(body, options);
      // 보낸 초안의 세대가 지금 초안과 다르면 늦게 온 응답으로 새 초안 화면을 덮지 않는다
      if (generation !== submitGeneration.current) return;
      const approvalId = acceptedApprovalId(out.data, TOOLS[tool].kind);
      if (approvalId === null) {
        // 2xx인데 승인 업무 모양을 읽지 못했다. 다시 제출하지 말고 목록 새로 고침을 안내한다
        setUncertain(true);
        setNotice({ tone: 'bad', text: UNCERTAIN_TEXT });
        return;
      }
      setCreatedId(approvalId);
      // 같은 화면의 승인 목록과 셸의 승인 수에 새 업무가 보이게 한다
      void approvalsChanged(client);
      setNotice({ tone: 'ok', text: TOOLS[tool].doneText });
    } catch (e) {
      const { status } = failureOf(e);
      const isUnheard = status === 0;
      if (isUnheard) void approvalsChanged(client);
      if (generation !== submitGeneration.current) return;
      setNotice({ tone: 'bad', text: isUnheard ? OUTCOME_UNKNOWN_TEXT : paymentToolProblemOf(problemOf(e), status).text });
    } finally {
      setBusy(false);
    }
  };

  return { input, changeDraft, fieldError, notice, locked, createdId, submit };
}
