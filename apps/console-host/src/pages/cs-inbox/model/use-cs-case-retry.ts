// SCR-045 닿지 않은 알림의 CS 건 다시 열기(createOpsNotificationCsCaseRetry, cs_agent·cs_lead, F-06-9-queue).
// 본문 없이 X-Requested-With만 단다(재인증·멱등 키 없음, notify §4.10.1).
import { useState } from 'react';
import { csCaseRetryResultOf, type CsCaseRetryResult, type DeliveryView, type ProblemLike } from './deliveries';
import { ops, type DeskNotice } from './use-case-desk';

export function useCsCaseRetry({ load, setNotice }: { load: () => Promise<void>; setNotice: (notice: DeskNotice | null) => void }) {
  /** CS 건 다시 열기를 보내는 중인 배송 ID(두 번 누르지 않게) */
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const retryCsCase = async (delivery: DeliveryView) => {
    setRetryingId(delivery.deliveryId);
    setNotice(null);
    let outcome: CsCaseRetryResult;
    try {
      const { createOpsNotificationCsCaseRetry } = await ops();
      await createOpsNotificationCsCaseRetry(delivery.deliveryId, { headers: { 'X-Requested-With': 'XMLHttpRequest' } as HeadersInit });
      outcome = csCaseRetryResultOf({ status: 202 });
    } catch (e) {
      outcome = csCaseRetryResultOf(e as ProblemLike);
    } finally {
      setRetryingId(null);
    }
    setNotice({ tone: outcome.reload ? 'ok' : 'bad', text: outcome.text });
    if (outcome.reload) await load();
  };

  return { retryingId, retryCsCase };
}
