// SCR-046 결제 도구 1: 결제사 단건 조회(P-T80, ADR-0477 결정 2). 물을 ID 둘과 그 답을 갖는다.
import { useRef, useState } from 'react';
import { failureOf } from '@/shared/api/ops-read';
import { problemOf } from './decision-failure';
import { paymentLookupOf, paymentToolProblemOf, type PaymentLookup } from './payment-tools';

const ops = () => import('@peaket/api-client/endpoints/ops');
const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type LookupQuery = { orderId: string } | { paymentId: string };

/** 두 ID 가운데 하나만 받는다 */
function lookupQueryOf(orderText: string, paymentText: string): { ok: true; query: LookupQuery } | { ok: false; text: string } {
  const orderId = orderText.trim();
  const paymentId = paymentText.trim();
  if ((orderId === '') === (paymentId === '')) return { ok: false, text: '주문 ID 또는 결제 ID 가운데 하나만 넣어 주세요' };
  if (!LOWER_UUID.test(orderId || paymentId)) return { ok: false, text: 'ID는 소문자 UUID로 넣어 주세요' };
  return { ok: true, query: orderId ? { orderId } : { paymentId } };
}

export function usePaymentLookup() {
  const [orderId, setOrderId] = useState('');
  const [paymentId, setPaymentId] = useState('');
  const [result, setResult] = useState<PaymentLookup | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  /** 늦게 온 답이 새 ID의 화면을 덮지 않게 한다(IR-02) */
  const lookupRequest = useRef(0);

  /** 물을 ID가 바뀌었다. 진행 중인 조회의 답은 버리므로 잠금도 여기서 푼다 */
  const clearLookupResult = (): void => {
    lookupRequest.current += 1;
    setLookupBusy(false);
    setResult(null);
    setFailure(null);
  };

  const lookupPayment = async (): Promise<void> => {
    if (lookupBusy) return;
    const asked = lookupQueryOf(orderId, paymentId);
    if (!asked.ok) {
      setFailure(asked.text);
      return;
    }
    const request = ++lookupRequest.current;
    setLookupBusy(true);
    setResult(null);
    setFailure(null);
    try {
      const { getOpsPaymentToolPgLookup } = await ops();
      const out = await getOpsPaymentToolPgLookup(asked.query);
      if (request !== lookupRequest.current) return;
      const parsed = paymentLookupOf(out.data);
      if (parsed === null) {
        setFailure('조회 결과를 읽지 못했습니다. 다시 시도해 주세요');
        return;
      }
      setResult(parsed);
    } catch (e) {
      if (request !== lookupRequest.current) return;
      setFailure(paymentToolProblemOf(problemOf(e), failureOf(e).status).text);
    } finally {
      if (request === lookupRequest.current) setLookupBusy(false);
    }
  };

  return {
    orderId,
    paymentId,
    changeOrderId: (value: string) => {
      setOrderId(value);
      clearLookupResult();
    },
    changePaymentId: (value: string) => {
      setPaymentId(value);
      clearLookupResult();
    },
    result,
    failure,
    busy: lookupBusy,
    lookupPayment,
  };
}
