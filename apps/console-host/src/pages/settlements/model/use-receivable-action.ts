// SCR-049 ⑤ 미수금 동작(보증 충당·청구·회수·손실, F-07-15-scr049): 확인 대화상자 → 공용 재인증 → 전송.
import { useState } from 'react';
import { ApiError } from '@peaket/api-client';
import { receivableAnswered } from './payout-queries';
import { receivableBody, receivableFormError, receivableKeyAfter, receivableProblem, receivableResult, type ReceivableActionKind, type ReceivableActionView, type ReceivableForm, type ReceivableFormError, type ReceivableRow } from './settlement-payout';
import { newKey, type PayoutDesk } from './use-payout-desk';

/** 확인 대화상자의 상태(계획 §3.3). 멱등 키는 대화상자를 열 때 한 번 만들고 그 대화상자의 다시 시도에 쓴다 */
interface ReceivableDialogState {
  row: ReceivableRow;
  kind: ReceivableActionKind;
  action: ReceivableActionView;
  form: ReceivableForm;
  key: string;
  error: ReceivableFormError | null;
  busy: boolean;
}

export function useReceivableAction(desk: PayoutDesk) {
  const { client, busy, setBusy, setNotice, load } = desk;
  const [receivableDialog, setReceivableDialog] = useState<ReceivableDialogState | null>(null);
  const [receivableReauthOpen, setReceivableReauthOpen] = useState(false);

  const openReceivable = (row: ReceivableRow, action: ReceivableActionView) => {
    if (action.disabled) return;
    const nextKey = newKey();
    setReceivableDialog({ row, kind: action.kind, action, form: { reason: '', amount: '' }, key: nextKey, error: null, busy: false });
  };

  const confirmReceivable = () => {
    if (!receivableDialog || busy) return;
    const error = receivableFormError(receivableDialog.kind, receivableDialog.row.remaining, receivableDialog.form);
    if (error) {
      setReceivableDialog((d) => (d ? { ...d, error } : d));
      return;
    }
    setReceivableDialog((d) => (d ? { ...d, error: null } : d));
    setReceivableReauthOpen(true);
  };

  const runReceivable = async (token: string) => {
    if (!receivableDialog || busy) return;
    setBusy(true);
    setReceivableDialog((d) => (d ? { ...d, busy: true, error: null } : d));
    try {
      const ops = await import('@peaket/api-client/endpoints/ops');
      const headers = { 'Idempotency-Key': receivableDialog.key, 'x-reauth-token': token };
      let raw: unknown;
      switch (receivableDialog.kind) {
        case 'GUARANTEE':
          raw = (await ops.createOpsReceivableGuaranteeCollection(receivableDialog.row.receivableId, receivableBody('GUARANTEE', receivableDialog.form), { headers })).data;
          break;
        case 'BILLING':
          raw = (await ops.createOpsReceivableBilling(receivableDialog.row.receivableId, receivableBody('BILLING', receivableDialog.form), { headers })).data;
          break;
        case 'COLLECTION': {
          const body = receivableBody('COLLECTION', receivableDialog.form);
          raw = (await ops.createOpsReceivableCollection(receivableDialog.row.receivableId, body, { headers })).data;
          break;
        }
        case 'WRITE_OFF':
          raw = (await ops.createOpsReceivableWriteOff(receivableDialog.row.receivableId, receivableBody('WRITE_OFF', receivableDialog.form), { headers })).data;
          break;
      }
      const result = receivableResult(receivableDialog.kind, receivableDialog.row, asRecord(raw));
      setReceivableReauthOpen(false);
      if (!result) {
        setReceivableDialog(null);
        await load();
        return;
      }
      receivableAnswered(client, result.row);
      setReceivableDialog(null);
      setNotice({ tone: 'ok', text: result.notice });
    } catch (e) {
      const problem = receivableProblem(e);
      const key = receivableKeyAfter(receivableDialog.key, { status: e instanceof ApiError ? e.status : 0, type: e instanceof ApiError ? e.type : undefined });
      setReceivableReauthOpen(false);
      // 창이 남으면 까닭은 창 안에만 적는다. 화면 위 알림은 창에 가려 보이지 않는다
      if (problem.reload) {
        setReceivableDialog(null);
        setNotice({ tone: 'bad', text: problem.text });
        await load();
      } else if (problem.close) {
        setReceivableDialog(null);
        setNotice({ tone: 'bad', text: problem.text });
      } else {
        const focus = problem.focus;
        setReceivableDialog((d) => (d ? { ...d, key: key ?? newKey(), busy: false, error: { field: focus, text: problem.text } } : d));
      }
    } finally {
      setBusy(false);
      setReceivableDialog((d) => (d ? { ...d, busy: false } : d));
    }
  };

  return {
    receivableDialog,
    openReceivable,
    closeReceivable: () => setReceivableDialog(null),
    changeForm: (form: ReceivableForm) => setReceivableDialog((d) => (d ? { ...d, form } : d)),
    confirmReceivable,
    receivableReauthOpen,
    closeReauth: () => setReceivableReauthOpen(false),
    runReceivable,
  };
}

/** 응답 data를 모양 검사 함수(receivableResult)에 넘길 수 있게 객체로 좁힌다 */
function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}
