// SCR-049 포트원 일괄 지급 실행 기록(operator). 콘솔에서 실행한 뒤 받은 일괄 지급 ID를 묶음에 적는다.
import { useState } from 'react';
import { mayHaveChanged, writeProblemText } from './payout-problem';
import type { BatchRow } from './settlement-payout';
import type { PayoutDesk } from './use-payout-desk';

export function usePortoneExecution({ desk, selectedBatch, write }: { desk: PayoutDesk; selectedBatch: BatchRow | null; write: boolean }) {
  const { busy, setBusy, setNotice, load, sendOnce } = desk;
  const [portoneOpen, setPortoneOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // 적은 ID는 그 묶음의 것이다. 다른 묶음을 고르면 그 묶음의 칸은 비어 있다
  const [typed, setTyped] = useState<Record<string, string>>({});
  const batchId = selectedBatch?.batchId ?? '';
  const bulkPayoutId = typed[batchId] ?? '';
  const setBulkPayoutId = (value: string) => setTyped((prev) => ({ ...prev, [batchId]: value }));

  const recordPortone = async () => {
    if (!selectedBatch || bulkPayoutId.trim() === '' || !write || busy) return;
    setBusy(true);
    setNotice(null);
    setProblem(null);
    try {
      const ops = await import('@peaket/api-client/endpoints/ops');
      const body = { bulkPayoutId: bulkPayoutId.trim() };
      await sendOnce(['portone-execution', batchId, body], (key) => ops.createOpsPayoutBatchPortoneExecution(batchId, body, { headers: { 'Idempotency-Key': key } }));
      setPortoneOpen(false);
      setBulkPayoutId('');
      setNotice({ tone: 'ok', text: '포트원 일괄 지급 실행을 기록했습니다.' });
      await load();
    } catch (e) {
      setProblem(writeProblemText(e));
      if (mayHaveChanged(e)) await load();
    } finally {
      setBusy(false);
    }
  };

  return {
    portoneOpen,
    openPortone: () => {
      setProblem(null);
      setPortoneOpen(true);
    },
    closePortone: () => setPortoneOpen(false),
    bulkPayoutId,
    setBulkPayoutId,
    problem,
    recordPortone,
  };
}

export type PortoneExecution = ReturnType<typeof usePortoneExecution>;
