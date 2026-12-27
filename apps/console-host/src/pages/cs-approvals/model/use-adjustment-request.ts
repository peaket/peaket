// SCR-046 이의 없는 정산 조정 요청의 초안과 보내기(F-06-3 S3, settlement §4.3·§9). 지금 적힌 정산서를 읽은 뒤에만 보낸다.
// 같은 초안을 다시 보내면 같은 Idempotency-Key를 쓴다(submissionKeyOf).
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { approvalsChanged } from '@/shared/api/approvals-query';
import { failureOf } from '@/shared/api/ops-read';
import { OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import { problemOf } from './decision-failure';
import type { SettlementBrief } from './live';
import {
  adjustmentDraftKey,
  adjustmentDraftOf,
  adjustmentOutcomeOf,
  adjustmentProblemOf,
  briefAllowsAdjustment,
  statementIdOf,
  submissionKeyOf,
  type AdjustmentDraftInput,
  type SubmissionKey,
} from './settlement-adjustment';
import { useAdjustmentBrief } from './use-adjustment-brief';
import type { DeskNotice } from './use-approval-desk';

const ops = () => import('@peaket/api-client/endpoints/ops');

type Field = keyof AdjustmentDraftInput;

const EMPTY_INPUT: AdjustmentDraftInput = { statementId: '', amount: '', reasonCode: 'LEDGER_ERROR', evidenceNote: '' };

export function useAdjustmentRequest() {
  const client = useQueryClient();
  const { read, clear, refuse, load } = useAdjustmentBrief();
  const [input, setInput] = useState(EMPTY_INPUT);
  const [fieldError, setFieldError] = useState<{ field: Field; text: string } | null>(null);
  const [notice, setNotice] = useState<DeskNotice | null>(null);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [submission, setSubmission] = useState<SubmissionKey | null>(null);
  /** 정산서를 바꾼 횟수. 보낸 뒤 바뀌었으면 늦은 답을 지금 정산서의 결과로 알리지 않는다 */
  const statementTurn = useRef(0);
  const statementRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const evidenceRef = useRef<HTMLTextAreaElement>(null);

  const readBrief = read.state === 'ready' ? read.brief : null;
  const inputId = statementIdOf(input.statementId);
  /** 지금 적힌 정산서의 것일 때만 보이고 쓴다. 다른 정산서의 금액으로 요청하지 않는다 */
  const brief: SettlementBrief | null = inputId.ok && readBrief?.statementId === inputId.value ? readBrief : null;
  const gate = brief ? briefAllowsAdjustment(brief) : null;
  /** 보내는 중이거나, 이미 만들었거나, 만들었는지 모르는 요청은 다시 보내지 않는다 */
  const locked = busy || uncertain || createdId !== null;

  const refuseField = (field: Field, text: string): void => {
    setFieldError({ field, text });
    if (field === 'amount') amountRef.current?.focus();
    else if (field === 'evidenceNote') evidenceRef.current?.focus();
    else if (field === 'statementId') statementRef.current?.focus();
  };

  const changeDraft = (field: Exclude<Field, 'statementId'>, value: string): void => setInput((old) => ({ ...old, [field]: value }));

  /** 정산서 ID를 바꾸면 앞서 읽은 브리프·초안 키를 지운다(다른 정산서의 금액으로 요청하지 않게) */
  const changeStatementId = (value: string): void => {
    statementTurn.current += 1;
    setInput((old) => ({ ...old, statementId: value }));
    clear();
    setSubmission(null);
    setCreatedId(null);
    setUncertain(false);
    setNotice(null);
    setFieldError(null);
  };

  /** again이 아니면 이미 읽은 정산서를 다시 묻지 않는다(실패한 읽기는 다시 시도한다) */
  const loadBrief = async (again = false): Promise<void> => {
    if (!inputId.ok) {
      refuse(inputId.text);
      refuseField('statementId', inputId.text);
      return;
    }
    if (!again && brief !== null) return;
    setFieldError(null);
    if (!(await load(inputId.value))) return;
    setNotice(null);
    setCreatedId(null);
  };

  const submit = async (): Promise<void> => {
    if (locked) return;
    const parsed = adjustmentDraftOf(input);
    if (!parsed.ok) {
      refuseField(parsed.field, parsed.text);
      return;
    }
    if (gate === null) {
      setNotice({ tone: 'bad', text: '지금 입력한 정산서의 금액 항목을 불러오지 못해 조정 요청을 보낼 수 없습니다.' });
      return;
    }
    if (!gate.allowed) {
      setNotice({ tone: 'bad', text: gate.text ?? '지금 상태에서는 조정할 수 없습니다' });
      return;
    }
    setBusy(true);
    setFieldError(null);
    setNotice(null);
    const draftKey = adjustmentDraftKey(parsed);
    const key = submissionKeyOf(submission, draftKey, () => crypto.randomUUID());
    setSubmission({ draftKey, key });
    const turn = statementTurn.current;
    try {
      const { createOpsSettlementAdjustment } = await ops();
      const out = await createOpsSettlementAdjustment(
        parsed.statementId,
        { amount: parsed.amount, reasonCode: parsed.reasonCode, evidenceNote: parsed.evidenceNote },
        { headers: { 'Idempotency-Key': key } },
      );
      // 같은 화면의 승인 목록과 셸의 승인 수에 새 업무가 보이게 한다
      void approvalsChanged(client);
      if (turn !== statementTurn.current) return;
      const outcome = adjustmentOutcomeOf(out.data);
      if (!outcome.ok) {
        // 2xx인데 모양을 읽지 못했다. 다시 제출하지 말고 목록 새로 고침을 안내한다(같은 키를 다시 쓰지 않는다)
        setUncertain(true);
        setNotice({ tone: 'bad', text: outcome.text });
        return;
      }
      // 안내를 바로 unmount시키지 않는다. 확인한 뒤 [상세 열기]로 이동한다(IR-05)
      setCreatedId(outcome.approvalId);
      setNotice({ tone: 'ok', text: '조정 요청을 만들었습니다. commander가 승인하면 적용됩니다.' });
    } catch (e) {
      const { status } = failureOf(e);
      const isUnheard = status === 0;
      if (isUnheard) void approvalsChanged(client);
      if (turn !== statementTurn.current) return;
      const problem = adjustmentProblemOf(problemOf(e), status);
      setNotice({ tone: 'bad', text: isUnheard ? OUTCOME_UNKNOWN_TEXT : problem.text });
      // 다시 읽어도 까닭은 지우지 않는다. 정산서 상태가 그대로면 이 글이 유일한 설명이다
      if (isUnheard || problem.reloadBrief) await load(parsed.statementId);
    } finally {
      setBusy(false);
    }
  };

  return {
    input,
    changeStatementId,
    changeDraft,
    statementRef,
    amountRef,
    evidenceRef,
    fieldError,
    read,
    brief,
    /** 읽은 정산서가 조정을 막는 까닭. 막지 않거나 아직 읽지 않았으면 null이다 */
    blockedWhy: gate !== null && !gate.allowed ? gate.text : null,
    canSubmit: !locked && gate?.allowed === true,
    loadBrief,
    submit,
    notice,
    createdId,
  };
}
