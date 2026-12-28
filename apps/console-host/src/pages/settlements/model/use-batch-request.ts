// SCR-049 지급 묶음 확인 요청(operator). 적던 값은 창을 닫아도 남는다.
import { useState } from 'react';
import { ApiError } from '@peaket/api-client';
import { InputError } from './payout-problem';
import type { PgStore } from './settlement-payout';
import type { PayoutDesk } from './use-payout-desk';

type Pg = 'TOSS' | 'PORTONE';

export interface BatchRequestForm {
  pg: Pg;
  pgStore: PgStore;
  portoneAmount: string;
  observedAt: string;
}

/** 'YYYY-MM-DDTHH:mm'. datetime-local 칸이 받는 길이다 */
const DATETIME_LOCAL_LENGTH = 16;

/** 적은 잔액. 비었거나 0 이상의 정수가 아니면 null이다(빈칸을 0원으로 읽지 않는다) */
function balanceOf(typed: string): number | null {
  const digits = typed.replaceAll(',', '').trim();
  if (digits === '') return null;
  const amount = Number(digits);
  return Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
}

export function useBatchRequest({ desk, payoutDate, write }: { desk: PayoutDesk; payoutDate: string; write: boolean }) {
  const { busy, setBusy, setNotice, load, sendOnce, tellWriteProblem } = desk;
  const [requestOpen, setRequestOpen] = useState(false);
  const [form, setForm] = useState<BatchRequestForm>({
    pg: 'TOSS',
    pgStore: 'STANDARD',
    portoneAmount: '',
    observedAt: new Date().toISOString().slice(0, DATETIME_LOCAL_LENGTH),
  });

  const requestBatch = async () => {
    if (!write || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const ops = await import('@peaket/api-client/endpoints/ops');
      const body: { pg: Pg; pgStore: PgStore; payoutDate: string; portoneBalance?: { amount: number; observedAt: string } } = {
        pg: form.pg,
        pgStore: form.pgStore,
        payoutDate,
      };
      if (form.pg === 'PORTONE') {
        const amount = balanceOf(form.portoneAmount);
        if (amount === null) throw new InputError('포트원 지급대행 계좌 잔액을 적어 주세요');
        body.portoneBalance = { amount, observedAt: new Date(form.observedAt).toISOString() };
      }
      await sendOnce(['batch', body], (key) => ops.createOpsPayoutBatch(body, { headers: { 'Idempotency-Key': key } }));
      setRequestOpen(false);
      setNotice({ tone: 'ok', text: '지급 묶음 확인을 요청했습니다. commander가 승인하면 결제사에 지급을 요청합니다.' });
      await load();
    } catch (e) {
      await tellWriteProblem(e);
      if (e instanceof ApiError && e.status === 409 && e.type === 'payout-batch-exists') setRequestOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return {
    requestOpen,
    openRequest: () => setRequestOpen(true),
    closeRequest: () => setRequestOpen(false),
    form,
    change: (patch: Partial<BatchRequestForm>) => setForm((f) => ({ ...f, ...patch })),
    requestBatch,
  };
}

export type BatchRequest = ReturnType<typeof useBatchRequest>;
