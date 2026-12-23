'use client';
// 배송지 한 건 보기의 상태(openapi getPartnerMerchOrderDelivery). 읽을 때마다 개인정보 접속기록이 남으므로 사람이 누른 때만 읽는다.
// 닫으면 읽은 값을 버리고, 앞 주문의 늦은 답은 그리지 않는다.
import { useEffect, useRef, useState } from 'react';
import { getMerchDeliveryAddress, type MerchDeliveryAddress, type MerchOrderItem } from '@/shared/api/partner-live';

export interface DeliveryAddressView {
  item: MerchOrderItem;
  read: { status: 'loading' } | { status: 'ready'; address: MerchDeliveryAddress } | { status: 'failed'; error: unknown };
}

export function useDeliveryAddress() {
  const [view, setView] = useState<DeliveryAddressView | null>(null);
  const running = useRef<{ orderId: string; abort: AbortController } | null>(null);

  function stop() {
    running.current?.abort.abort();
    running.current = null;
  }
  useEffect(() => stop, []);

  async function open(item: MerchOrderItem) {
    // 두 번 눌러도 기록이 두 번 남지 않게 한다
    if (running.current?.orderId === item.orderId) return;
    stop();
    const mine = { orderId: item.orderId, abort: new AbortController() };
    running.current = mine;
    setView({ item, read: { status: 'loading' } });
    const read = await getMerchDeliveryAddress(item.orderId, mine.abort.signal).then(
      (address): DeliveryAddressView['read'] => ({ status: 'ready', address }),
      (error: unknown): DeliveryAddressView['read'] => ({ status: 'failed', error }),
    );
    if (running.current !== mine) return;
    running.current = null;
    setView({ item, read });
  }

  function close() {
    stop();
    setView(null);
  }

  return { view, open: (item: MerchOrderItem) => void open(item), close };
}
