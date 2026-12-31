// 한 휴대폰에 든 같은 회차의 표를 게이트에서 차례로 보이기(SCR-013, ADR-0708 결정 7). 저장된 카드만 보고 고른다.
import type { WalletCard } from '../../../features/wallet-sync/model.ts';

/** 이미 들어간 표. 게이트에서 앞에 보일 필요가 없다 */
const isPassed = (c: WalletCard): boolean => c.badge === '입장함' || c.badge === '퇴장함';

/** 이 기기에서 QR을 보일 수 있는 표인가. 다른 기기에 이어진 표는 그 기기에서만 열린다. 이 기기의 키(deviceKeyId)를 모르면 거르지 않는다 */
const isShownHere = (c: WalletCard, deviceKeyId: string | undefined): boolean => c.showQr && (deviceKeyId === undefined || !c.admissionKeyId || c.admissionKeyId === deviceKeyId);

/** 그 회차에서 QR을 보일 수 있는 표. 아직 들어가지 않은 표가 앞이고, 그 안에서는 목록 차례다 */
export function ticketsShownTogether(cards: readonly WalletCard[], eventId: string, deviceKeyId?: string): WalletCard[] {
  const shown = cards.filter((c) => c.eventId === eventId && isShownHere(c, deviceKeyId));
  return [...shown.filter((c) => !isPassed(c)), ...shown.filter(isPassed)];
}

/** 표가 두 장 넘게 있어 한 장씩 보일 만한 회차마다 그 표들 */
export function groupsShownTogether(cards: readonly WalletCard[], deviceKeyId?: string): WalletCard[][] {
  const eventIds = new Set(cards.filter((c) => c.eventId !== '' && isShownHere(c, deviceKeyId)).map((c) => c.eventId));
  return [...eventIds].map((id) => ticketsShownTogether(cards, id, deviceKeyId)).filter((group) => group.length > 1);
}

/** 손가락을 옆으로 민 것으로 보는 가장 짧은 거리(px) [가정]. 위아래로 더 움직였으면 화면을 내리는 것이다 */
const SWIPE_PX = 48;

/** 왼쪽으로 밀면 다음(1), 오른쪽으로 밀면 이전(-1), 아니면 0 */
export function swipeStepOf(movedX: number, movedY: number): -1 | 0 | 1 {
  if (Math.abs(movedX) < SWIPE_PX || Math.abs(movedX) <= Math.abs(movedY)) return 0;
  return movedX < 0 ? 1 : -1;
}
