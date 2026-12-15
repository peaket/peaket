'use client';
// 지금 쓸 수 있는 티켓을 가진 회차 ID(티켓 보유자 전용 굿즈와 수령 시간대를 고르는 데 쓴다, FR-015).
// 로그인한 팬만 내 티켓 목록을 한 번 읽는다. 읽기 전·비로그인·실패면 빈 목록이다. 살 수 있는지의 최종 판단은 주문 때 서버가 한다.
import { useEffect, useState } from 'react';
import { useFanSession } from '@/entities/me';

const USABLE = new Set<string | undefined>(['ISSUED', 'ACTIVE', 'TRANSFER_PENDING']);
const NONE: readonly string[] = [];

async function loadHeldEventIds(): Promise<string[]> {
  const [{ listTickets }, api] = await Promise.all([import('@peaket/api-client/endpoints/tickets'), import('@/shared/api')]);
  api.ensureBrowserApi();
  const r = await api.withFanRefresh(() => listTickets({ limit: 100 }));
  return (r.data.items ?? []).flatMap((t) => (t.eventId && USABLE.has(t.status) ? [t.eventId] : []));
}

export function useHeldEventIds(): readonly string[] {
  const { status } = useFanSession();
  const [ids, setIds] = useState(NONE);
  useEffect(() => {
    if (status !== 'member') return;
    let live = true;
    loadHeldEventIds().then(
      (list) => live && setIds(list),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [status]);
  return ids;
}
