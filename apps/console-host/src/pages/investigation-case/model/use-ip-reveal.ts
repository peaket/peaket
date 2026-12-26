// SCR-071 IP 원문 열기(UI-03). 연 원문은 이 상태에만 있고, 숨기거나 사건을 옮기거나 화면을 떠나면 사라진다.
import { useState } from 'react';
import { validateIpReveal, workbenchProblem } from './investigation-case';
import { investigations, type CaseDesk } from './use-case-desk';

type RevealedIp = { nodeId: string; ip: string };

export function useIpReveal({ caseId, setMessage }: CaseDesk) {
  const [revealed, setRevealed] = useState<RevealedIp[] | null>(null);
  const [reason, setReason] = useState('');
  const [selected, setSelected] = useState<string[]>([]);

  const open = async () => {
    const issue = validateIpReveal({ nodeIds: selected, reason });
    if (issue) {
      setMessage(issue);
      return;
    }
    try {
      const { createOpsFraudCaseIpReveal } = await investigations();
      const r = await createOpsFraudCaseIpReveal(caseId, { nodeIds: selected, reason } as never);
      const items = (r.data as unknown as { items?: RevealedIp[] }).items ?? [];
      setRevealed(items.map((x) => ({ nodeId: x.nodeId, ip: x.ip })));
    } catch (e) {
      setMessage(workbenchProblem(e));
    }
  };

  return {
    revealed,
    reason,
    setReason,
    selected,
    select: (nodeId: string, isOn: boolean) => setSelected((xs) => (isOn ? [...xs, nodeId] : xs.filter((x) => x !== nodeId))),
    open,
    hide: () => setRevealed(null),
  };
}

export type IpReveal = ReturnType<typeof useIpReveal>;
