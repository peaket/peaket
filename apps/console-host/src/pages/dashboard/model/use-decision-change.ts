// 결정 한 건 고치기: 창을 열 때 지금 판을 읽고, 그 판(If-Match)으로만 보낸다. 다른 사람이 먼저 고쳤으면 다시 읽어 바뀐 내용을 보인다.
import { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { UpdateOpsDecisionBody } from '@peaket/api-client/model';
import { failureOf } from '@/shared/api/ops-read';
import { isOutcomeUnknown, OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import { changeDecision, decisionsChanged, readDecision, type DecisionVersion } from './decision-queries';
import { decisionProblemText } from './decision-text';

export interface DecisionChangeDesk {
  current: DecisionVersion | null;
  problem: string | null;
  isSending: boolean;
  /** 저장되면 참 */
  send(change: UpdateOpsDecisionBody): Promise<boolean>;
}

export function useDecisionChange(decisionId: string): DecisionChangeDesk {
  const client = useQueryClient();
  const [current, setCurrent] = useState<DecisionVersion | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isSending, setSending] = useState(false);

  const read = useCallback(async () => {
    try {
      setCurrent(await readDecision(decisionId));
    } catch (e) {
      setCurrent(null);
      setProblem((before) => before ?? decisionProblemText(failureOf(e)));
    }
  }, [decisionId]);
  useEffect(() => void read(), [read]);

  const send = async (change: UpdateOpsDecisionBody): Promise<boolean> => {
    if (!current) return false;
    setSending(true);
    setProblem(null);
    try {
      await changeDecision(decisionId, current.etag, change);
      return true;
    } catch (e) {
      setProblem(isOutcomeUnknown(e) ? OUTCOME_UNKNOWN_TEXT : decisionProblemText(failureOf(e)));
      await read();
      return false;
    } finally {
      setSending(false);
      void decisionsChanged(client);
    }
  };
  return { current, problem, isSending, send };
}
