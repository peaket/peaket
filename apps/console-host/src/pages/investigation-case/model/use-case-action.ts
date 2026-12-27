// SCR-071 조치 요청(표 취소·이용 제한 걸기·풀기)과 정상 종료. 둘은 같은 사유 칸을 쓴다.
import { useState } from 'react';
import { actionDefaults, actionRequestBody, actionTargets, clearanceBody, fromLocalInput, validateActionRequest, validateClearance, type ActionRequestInput, type CaseDetail } from './investigation-case';
import { investigations, type CaseDesk } from './use-case-desk';

export type FraudAction = ActionRequestInput['fraudAction'];

export function useCaseAction({ caseId, setMessage, sendOnce, act }: CaseDesk, detail: CaseDetail | null) {
  const [reason, setReason] = useState('');
  const [fraudAction, setFraudAction] = useState<FraudAction>('CANCEL_TICKETS');
  /** 손으로 고른 계정. null이면 그 조치를 할 수 있는 계정 모두다 */
  const [picked, setPicked] = useState<string[] | null>(null);
  const [restrictionEnd, setRestrictionEnd] = useState('');

  /** 승인 업무가 생기고 다른 승인자가 확인해야 실행된다 */
  const request = async () => {
    if (!detail) return;
    const targets = picked ?? actionTargets(detail, fraudAction);
    if (targets.length === 0) {
      setMessage(fraudAction === 'LIFT_RESTRICTION' ? '대상 계정을 하나 이상 골라 주세요' : '소명이 불인정됐거나 기한이 지난 계정이 없어 조치를 요청할 수 없습니다');
      return;
    }
    const input: ActionRequestInput = {
      fraudAction,
      accountIds: targets,
      reason,
      ...(fraudAction === 'RESTRICT' ? { restrictionEndsAt: fromLocalInput(restrictionEnd) || actionDefaults(detail, { nowMs: Date.now() }).restrictionEndsAt! } : {}),
    };
    const issue = validateActionRequest(detail, input, { nowMs: Date.now(), cancelDeadlineMs: Date.parse(detail.cancelDeadlineAt) });
    if (issue) {
      setMessage(issue);
      return;
    }
    await act(async () => {
      const { createOpsFraudCaseActionRequest } = await investigations();
      const body = actionRequestBody(input);
      await sendOnce(['action-request', body], (key) => createOpsFraudCaseActionRequest(caseId, body as never, { headers: { 'idempotency-key': key } } as never));
    }, '조치를 요청했습니다. 다른 승인자가 승인 업무에서 확인해야 실행됩니다.');
  };

  const closeCase = async () => {
    const issue = validateClearance({ reason, outcomeLabel: 'HUMAN' });
    if (issue) {
      setMessage(issue);
      return;
    }
    const version = detail?.version ?? 1;
    await act(async () => {
      const { createOpsFraudCaseClearance } = await investigations();
      const body = clearanceBody({ reason, outcomeLabel: 'HUMAN' });
      await sendOnce(['clearance', version, body], (key) => createOpsFraudCaseClearance(caseId, body as never, { headers: { 'if-match': `"${version}"`, 'idempotency-key': key } } as never));
    });
  };

  return {
    reason,
    setReason,
    fraudAction,
    /** 조치마다 고를 수 있는 계정이 달라 고른 계정을 처음으로 되돌린다 */
    chooseAction: (next: FraudAction) => {
      setFraudAction(next);
      setPicked(null);
    },
    picked,
    setPicked,
    restrictionEnd,
    setRestrictionEnd,
    request,
    closeCase,
  };
}

export type CaseAction = ReturnType<typeof useCaseAction>;
