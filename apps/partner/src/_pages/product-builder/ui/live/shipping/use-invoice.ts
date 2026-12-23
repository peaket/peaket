'use client';
// 송장 한 건 등록의 상태(openapi putPartnerMerchOrderItemShipment). 멱등 키가 없는 쓰기라 판(If-Match)이 남의 송장을 지킨다.
// 주문을 고른 때의 판을 붙들고 있다가 그 판으로 보낸다. 적는 사이 목록이 다시 읽혀 판이 올라갔어도 새 판으로 보내지 않는다.
// 새 판은 서버가 412로 거절해 사람에게 알리고, 지금 송장을 다시 읽어 보인 뒤에만 쓴다.
import { useRef, useState } from 'react';
import { putShipment, type MerchOrderItem } from '@/shared/api/partner-live';
import { isAnswerLost, isConflict, isPreconditionFailed } from '@/shared/api/problem';
import { useSending } from '@/shared/lib/use-sending';
import { CARRIERS, canRegisterInvoice, checkInvoice, lostText, refusalText, type InvoiceCheck } from '../../../model/shipping-live';
import type { Notice } from '../NoticeBanner';

interface PickedOrder {
  itemId: string;
  /** 고른 때의 판 */
  version: number;
}

export interface UseInvoiceOptions {
  items: readonly MerchOrderItem[];
  refresh: () => Promise<readonly MerchOrderItem[] | null>;
  say: (notice: Notice | null) => void;
}

export type Invoice = ReturnType<typeof useInvoice>;

export function useInvoice({ items, refresh, say }: UseInvoiceOptions) {
  const [picked, setPicked] = useState<PickedOrder | null>(null);
  const [carrier, setCarrier] = useState(CARRIERS[0]!.code);
  const [trackingNo, setTrackingNo] = useState('');
  const [errors, setErrors] = useState<InvoiceCheck['errors'] & { order?: string }>({});
  const { isSending, send } = useSending();
  const trackingRef = useRef<HTMLInputElement>(null);

  const choices = items.filter(canRegisterInvoice);
  /** 고른 주문이 거르기나 상태 변화로 목록에서 빠지면 없다. 다른 주문으로 대신하지 않는다 */
  const target = choices.find((item) => item.itemId === picked?.itemId) ?? null;

  /** 줄의 버튼과 고르기 칸이 함께 쓴다. 둘 다 고른 때의 판을 붙든다 */
  function pick(itemId: string) {
    const item = choices.find((x) => x.itemId === itemId);
    setPicked(item ? { itemId, version: item.version } : null);
    setErrors({});
  }

  function pickFromList(itemId: string) {
    pick(itemId);
    trackingRef.current?.focus();
  }

  function finish() {
    setPicked(null);
    setTrackingNo('');
    say({ kind: 'ok', text: '송장을 등록했습니다.' });
  }

  async function register() {
    if (picked === null || target === null) {
      setErrors({ order: picked === null ? '송장을 넣을 주문을 골라 주세요' : '고른 주문이 지금 목록에 없습니다. 주문을 다시 골라 주세요' });
      return;
    }
    const check = checkInvoice(carrier, trackingNo);
    setErrors(check.errors);
    if (!check.ok) return;
    const input = { carrier, trackingNo: trackingNo.trim() };
    say(null);
    try {
      await putShipment(picked.itemId, input, picked.version);
    } catch (e) {
      await recover(e, picked, input);
      return;
    }
    finish();
    void refresh();
  }

  async function recover(e: unknown, sent: PickedOrder, input: { carrier: string; trackingNo: string }) {
    const isLost = isAnswerLost(e);
    say({ kind: 'error', text: isLost ? lostText(e, '송장 등록') : refusalText(e, '송장을 등록하지 못했습니다. 잠시 뒤 다시 시도해 주세요.') });
    if (!isLost && !isPreconditionFailed(e) && !isConflict(e)) return;
    const now = (await refresh())?.find((item) => item.itemId === sent.itemId);
    if (now === undefined) return;
    if (isLost) {
      const isRegistered = now.trackingCarrier === input.carrier && now.trackingNo === input.trackingNo;
      if (isRegistered) finish();
      return;
    }
    if (isPreconditionFailed(e)) setPicked({ itemId: sent.itemId, version: now.version });
  }

  return {
    choices,
    target,
    carrier,
    trackingNo,
    errors,
    isSending,
    trackingRef,
    pick,
    pickFromList,
    setCarrier,
    setTrackingNo,
    submit: () => void send(register),
  };
}
