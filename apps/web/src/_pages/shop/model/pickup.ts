// 목록 카드가 옵션 시트/담기에서 쓰는 수령 방식 후보(SCR-015, d5 §5.15, openapi pickupSlots).
// 상세 화면(pickupOptionsOf)과 같은 규칙이다. 수령 시간대가 있으면 '현장 수령' 한 줄 대신 그 시간대들을 고른다.
// 이 파일은 순수 함수만 둔다(node --test가 바로 불러 본다).
import type { PickupSlotView, ProductView } from '../../../entities/product/model.ts';
import type { ShopPickupOption } from '../../../entities/product/cart.ts';
import { dateTimeText, parseTime, timeText } from '../../../shared/lib/kst.ts';

export interface PickupSource {
  delivery: ProductView['delivery'];
  pickupSlots?: readonly PickupSlotView[];
}

/** 받을 수 있는 수령 방식. ship은 택배, slot:{id}는 그 시간대의 현장 수령, site는 시간대 없이 현장 수령이다 */
export function pickupOptionsForCart(p: PickupSource, ownsLinkedEvent: boolean): ShopPickupOption[] {
  if (p.delivery === 'pass') return [];
  const out: ShopPickupOption[] = [];
  if (p.delivery === 'ship-only' || p.delivery === 'ship-or-site') {
    out.push({ value: 'ship', label: '택배 배송', description: '배송지는 주문서에서 입력합니다' });
  }
  if (p.delivery === 'site-only' || p.delivery === 'ship-or-site') {
    const slots = (p.pickupSlots ?? []).filter((s) => !s.ticketHoldersOnly || ownsLinkedEvent);
    if (slots.length === 0) {
      out.push({ value: 'site', label: '현장 수령', description: '수령 시간대는 주문서에서 고릅니다' });
    }
    for (const slot of slots) {
      const start = parseTime(slot.startsAt);
      const end = parseTime(slot.endsAt);
      if (start === undefined || end === undefined) continue;
      out.push({
        value: `slot:${slot.pickupSlotId}`,
        label: `${dateTimeText(start)} ~ ${timeText(end)}`,
        description: slot.ticketHoldersOnly ? '티켓 소지자 전용 수령 시간대' : '현장 수령 시간대',
      });
    }
  }
  return out;
}
