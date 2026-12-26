// SCR-049 포트원 일괄 지급 실행 기록(operator·commander). 콘솔에서 실행한 뒤 받은 일괄 지급 ID를 묶음에 적는다.
import { useState } from 'react';
import type { BatchRow } from './settlement-payout';
import { newKey, type PayoutDesk } from './use-payout-desk';

export function usePortoneExecution({ desk, selectedBatch, write }: { desk: PayoutDesk; selectedBatch: BatchRow | null; write: boolean }) {
  const { busy, setBusy, setNotice, load, tellWriteProblem } = desk;
  const [portoneOpen, setPortoneOpen] = useState(false);
  const [bulkPayoutId, setBulkPayoutId] = useState('');

  const recordPortone = async () => {
    if (!selectedBatch || bulkPayoutId.trim() === '' || !write || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const ops = await import('@peaket/api-client/endpoints/ops');
      await ops.createOpsPayoutBatchPortoneExecution(selectedBatch.batchId, { bulkPayoutId: bulkPayoutId.trim() }, { headers: { 'Idempotency-Key': newKey() } });
      setPortoneOpen(false);
      setBulkPayoutId('');
      setNotice({ tone: 'ok', text: '포트원 일괄 지급 실행을 기록했습니다.' });
      await load();
    } catch (e) {
      await tellWriteProblem(e);
    } finally {
      setBusy(false);
    }
  };

  return {
    portoneOpen,
    openPortone: () => setPortoneOpen(true),
    closePortone: () => setPortoneOpen(false),
    bulkPayoutId,
    setBulkPayoutId,
    recordPortone,
  };
}

export type PortoneExecution = ReturnType<typeof usePortoneExecution>;
