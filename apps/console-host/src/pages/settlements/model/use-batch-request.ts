// SCR-049 지급 묶음 확인 요청(operator). 적던 값은 창을 닫아도 남고, 실패하면 창 안에 까닭을 보인다.
import { useState } from 'react';
import { ApiError } from '@peaket/api-client';
import { fromKstInput, toKstInput } from '@/shared/lib/kst-input';
import { InputError, mayHaveChanged, problemText, writeProblemText } from './payout-problem';
import type { PgStore } from './settlement-payout';
import type { PayoutDesk } from './use-payout-desk';

type Pg = 'TOSS' | 'PORTONE';

export interface BatchRequestForm {
  pg: Pg;
  pgStore: PgStore;
  portoneAmount: string;
  /** 잔액을 본 시각. KST로 보이고 받는다 */
  observedAt: string;
}

const nowInput = (): string => toKstInput(new Date().toISOString());

/** 적은 잔액. 비었거나 0 이상의 정수가 아니면 null이다(빈칸을 0원으로 읽지 않는다) */
function balanceOf(typed: string): number | null {
  const digits = typed.replaceAll(',', '').trim();
  if (digits === '') return null;
  const amount = Number(digits);
  return Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
}

/** 포트원 잔액 칸 둘. 하나라도 틀리면 보내지 않는다 */
function portoneBalanceOf({ portoneAmount, observedAt }: BatchRequestForm): { amount: number; observedAt: string } {
  const amount = balanceOf(portoneAmount);
  if (amount === null) throw new InputError('포트원 지급대행 계좌 잔액을 적어 주세요');
  const seenAt = fromKstInput(observedAt);
  if (seenAt === null) throw new InputError('잔액을 본 시각을 적어 주세요');
  if (Date.parse(seenAt) > Date.now()) throw new InputError('잔액을 본 시각은 지금보다 뒤일 수 없습니다');
  return { amount, observedAt: seenAt };
}

export function useBatchRequest({ desk, payoutDate, write }: { desk: PayoutDesk; payoutDate: string; write: boolean }) {
  const { busy, setBusy, setNotice, load, sendOnce } = desk;
  const [requestOpen, setRequestOpen] = useState(false);
  const [form, setForm] = useState<BatchRequestForm>({ pg: 'TOSS', pgStore: 'STANDARD', portoneAmount: '', observedAt: '' });
  const [problem, setProblem] = useState<string | null>(null);

  const requestBatch = async () => {
    if (!write || busy) return;
    setBusy(true);
    setNotice(null);
    setProblem(null);
    try {
      const body: { pg: Pg; pgStore: PgStore; payoutDate: string; portoneBalance?: { amount: number; observedAt: string } } = {
        pg: form.pg,
        // 포트원은 상점을 나누지 않는다. 앞에서 고른 토스페이먼츠 상점이 따라가지 않게 한다
        pgStore: form.pg === 'PORTONE' ? 'STANDARD' : form.pgStore,
        payoutDate,
        ...(form.pg === 'PORTONE' ? { portoneBalance: portoneBalanceOf(form) } : {}),
      };
      const ops = await import('@peaket/api-client/endpoints/ops');
      await sendOnce(['batch', body], (key) => ops.createOpsPayoutBatch(body, { headers: { 'Idempotency-Key': key } }));
      setRequestOpen(false);
      setNotice({ tone: 'ok', text: '지급 묶음 확인을 요청했습니다. commander가 승인하면 결제사에 지급을 요청합니다.' });
      await load();
    } catch (e) {
      // 이미 있는 묶음은 이 창에서 더 할 일이 없다. 닫고 화면에 알린 뒤 그 묶음을 다시 읽는다
      if (e instanceof ApiError && e.type === 'payout-batch-exists') {
        setRequestOpen(false);
        setNotice({ tone: 'bad', text: problemText(e) });
      } else setProblem(writeProblemText(e));
      if (mayHaveChanged(e)) await load();
    } finally {
      setBusy(false);
    }
  };

  return {
    requestOpen,
    openRequest: () => {
      setProblem(null);
      // 적던 잔액이 없으면 지금을 본 시각으로 채운다. 적던 잔액이 있으면 그때 본 시각을 지킨다
      setForm((f) => (f.portoneAmount.trim() === '' ? { ...f, observedAt: nowInput() } : f));
      setRequestOpen(true);
    },
    closeRequest: () => setRequestOpen(false),
    form,
    change: (patch: Partial<BatchRequestForm>) => setForm((f) => ({ ...f, ...patch })),
    problem,
    requestBatch,
  };
}

export type BatchRequest = ReturnType<typeof useBatchRequest>;
