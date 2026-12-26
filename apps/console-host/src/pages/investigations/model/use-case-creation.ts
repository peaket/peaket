// SCR-070 후보 묶음으로 사건 만들기: 대화상자의 대상·사유와 보내기.
import { useState } from 'react';
import { createCaseBody, type ClusterRow } from './investigations';
import { investigations, type InvestigationDesk } from './use-investigation-desk';

export function useCaseCreation({ busy, setBusy, setMessage, load, tellWriteProblem }: InvestigationDesk) {
  /** 사건을 만들 후보 묶음. null이면 대화상자가 닫혀 있다 */
  const [cluster, setCluster] = useState<ClusterRow | null>(null);
  const [reason, setReason] = useState('');

  const create = async (clusterId: string) => {
    if (busy || reason === '') return;
    setBusy(true);
    try {
      const { createOpsFraudCase } = await investigations();
      await createOpsFraudCase(createCaseBody(clusterId, reason) as never);
      setMessage('');
      await load();
    } catch (e) {
      await tellWriteProblem(e);
    } finally {
      setCluster(null);
      setBusy(false);
    }
  };

  return {
    cluster,
    reason,
    setReason,
    open: (c: ClusterRow) => {
      setReason('');
      setCluster(c);
    },
    close: () => setCluster(null),
    create,
  };
}

export type CaseCreation = ReturnType<typeof useCaseCreation>;
