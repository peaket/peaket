// SCR-049 지급 묶음 확인 요청(operator·commander). 적던 값은 창을 닫아도 남는다.
import { useState } from 'react';
import { ApiError } from '@peaket/api-client';
import { InputError } from './payout-problem';
import { newKey, type PayoutDesk } from './use-payout-desk';

type Pg = 'TOSS' | 'PORTONE';
type PgStore = 'STANDARD' | 'ESCROW';

export interface BatchRequestForm {
  pg: Pg;
  pgStore: PgStore;
  portoneAmount: string;
  observedAt: string;
}

/** 'YYYY-MM-DDTHH:mm'. datetime-local 칸이 받는 길이다 */
const DATETIME_LOCAL_LENGTH = 16;

export function useBatchRequest({ desk, payoutDate, write }: { desk: PayoutDesk; payoutDate: string; write: boolean }) {
  const { busy, setBusy, setNotice, load, tellWriteProblem } = desk;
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
        const amount = Number(form.portoneAmount.replaceAll(',', ''));
        if (!Number.isSafeInteger(amount) || amount < 0) throw new InputError('포트원 지급대행 계좌 잔액을 적어 주세요');
        body.portoneBalance = { amount, observedAt: new Date(form.observedAt).toISOString() };
      }
      await ops.createOpsPayoutBatch(body, { headers: { 'Idempotency-Key': newKey() } });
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
