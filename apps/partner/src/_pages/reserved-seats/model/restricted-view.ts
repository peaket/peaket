// 시야 제한으로 유보한 좌석은 좌석맵에도 그렇게 적어야 팔 수 있다(ADR-0720). 팬에게 보이는 표시는 좌석맵의 것이다.
import type { ReservedSeat } from '@peaket/api-client/model';

/** 막을 좌석이 없으면 null. restrictedView가 없는 답은 표시를 모르는 것이라 막지 않고 서버가 정하게 둔다 */
export function unmarkedViewText(seats: readonly Pick<ReservedSeat, 'reason' | 'restrictedView'>[]): string | null {
  const unmarked = seats.filter((s) => s.reason === 'OBSTRUCTED_VIEW' && s.restrictedView === false).length;
  return unmarked === 0 ? null : `좌석맵에 '시야 제한'을 적지 않은 좌석 ${unmarked}석이 들어 있습니다. 좌석맵 에디터에서 표시해 승인을 받은 뒤 다시 해 주세요.`;
}
