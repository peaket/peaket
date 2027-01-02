// SCR-066 가린 값 열람(F-06-5): 사유 대화상자의 입력, 보내기, 연 값. 연 값은 이 훅을 부른 부품의 메모리에만 있고 그 부품이 사라지면 함께 사라진다.
import { useState } from 'react';
import { unmaskPlan, type FanDetail, type FanUnmasking, type UnmaskField } from './fans';
import { revealFan } from './fans-api';

export type RevealTarget = { kind: 'account' } | { kind: 'order'; orderId: string };
export interface RevealForm {
  target: RevealTarget;
  fields: UnmaskField[];
  reason: string;
  error: string | null;
  busy: boolean;
}
export type Revealed = FanUnmasking;

const emptyForm = (target: RevealTarget, fields: UnmaskField[]): RevealForm => ({ target, fields, reason: '', error: null, busy: false });

/** 열람할 계정. 주문에서 열 때는 계정의 가린 값을 몰라도 된다 */
export type RevealAccount = Pick<FanDetail, 'accountId'> & Partial<Pick<FanDetail, 'nameMasked' | 'phoneMasked' | 'emailMasked'>>;

export function useFanReveal(detail: RevealAccount | undefined) {
  const [revealed, setRevealed] = useState<Revealed | null>(null);
  const [orderRevealed, setOrderRevealed] = useState<Record<string, Revealed>>({});
  const [dialog, setDialog] = useState<RevealForm | null>(null);
  // 이 계정의 열람이 410(보존 끝)을 받았다. 요약 응답이 살아 보여도 [열람]을 막는다(화면 메모리에만 둔다)
  const [revealGone, setRevealGone] = useState(false);

  const openAccountReveal = () => {
    if (!detail) return;
    const fields: UnmaskField[] = [];
    if (detail.nameMasked) fields.push('NAME');
    if (detail.phoneMasked) fields.push('PHONE');
    if (detail.emailMasked) fields.push('EMAIL');
    setDialog(emptyForm({ kind: 'account' }, fields));
  };
  const openOrderReveal = (orderId: string) => setDialog(emptyForm({ kind: 'order', orderId }, ['NAME', 'PHONE']));

  const submitReveal = async () => {
    if (!dialog || !detail) return;
    const { target } = dialog;
    const plan = unmaskPlan({ fields: dialog.fields, reason: dialog.reason, ...(target.kind === 'order' ? { orderId: target.orderId } : {}) });
    if (!plan.ok) {
      setDialog({ ...dialog, error: plan.message });
      return;
    }
    setDialog({ ...dialog, busy: true, error: null });
    const r = await revealFan(detail.accountId, plan.body);
    if (r.kind === 'done') {
      if (target.kind === 'account') setRevealed(r.value);
      else setOrderRevealed((prev) => ({ ...prev, [target.orderId]: r.value }));
      setDialog(null);
      return;
    }
    if (r.kind === 'config') return;
    // 보존 끝(410 retention-ended): 대화상자에 그 글을 보이고 요약 [열람]도 막는다. 주문 줄 [열람]은 그대로다
    if (r.status === 410) setRevealGone(true);
    setDialog({ ...dialog, busy: false, error: r.message });
  };

  return { revealed, orderRevealed, revealGone, dialog, setDialog, openAccountReveal, openOrderReveal, submitReveal };
}
