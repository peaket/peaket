'use client';
// 지금 쓸 수 있는 티켓을 가진 회차 ID(티켓 보유자 전용 굿즈와 수령 시간대를 고르는 데 쓴다, FR-015).
// 로그인한 팬만 내 티켓 목록을 읽는다. 읽기 전·비로그인·실패면 빈 목록이다. 살 수 있는지의 최종 판단은 주문 때 서버가 한다.
import { useLateQuery } from '@peaket/api-client/query/late';
import { useFanSession } from '@/entities/me';

const NONE: readonly string[] = [];
const loadHeld = async () => (await import('@/entities/ticket/browser')).lateHeldEventIds();

export function useHeldEventIds(): readonly string[] {
  const { status } = useFanSession();
  const held = useLateQuery('', status === 'member' ? loadHeld : null);
  return status === 'member' && held.status === 'ready' ? held.data : NONE;
}
