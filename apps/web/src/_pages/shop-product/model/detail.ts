// SCR-015 굿즈 상세의 화면 값(openapi getShopProduct, FR-014·015, docs/frontend.md §2.5 '/shop/[productId]' 행).
// 응답 → 화면 값 매핑은 entities/product(model.ts)가 하고, 이 파일은 경로 꼴·오류 갈래·수령 방식 고르기·판매 기간 문구를 맡는다.
// 이 파일은 순수 함수만 둔다(node --test가 바로 불러 본다).
import type { ShopProductDetailView } from '../../../entities/product/model.ts';
import { dateTimeText, parseTime, timeText } from '../../../shared/lib/kst.ts';

/** 수령 방식 고르기 한 줄(옵션 시트·상세의 RadioGroup이 함께 받는 모양) */
export interface PickupOption {
  value: string;
  label: string;
  description?: string;
}

/** 실제 상품 ID 꼴(소문자 UUID, data.md product.id). 목업 상품(gds-…)은 미리보기 보드가 맡는다 */
const ID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isShopProductId(id: string): boolean {
  return typeof id === 'string' && ID_SHAPE.test(id);
}

/** API 오류 → 화면 갈래. 404는 없는 상품(기존 not-found 화면), 그 밖은 오류 화면(문의 번호·다시 시도)이다 */
export function loadFailureOf(e: unknown): { kind: 'missing' } | { kind: 'error'; traceId?: string } {
  const o = typeof e === 'object' && e !== null ? (e as { status?: unknown; traceId?: unknown }) : {};
  if (o.status === 404) return { kind: 'missing' };
  return typeof o.traceId === 'string' && o.traceId !== '' ? { kind: 'error', traceId: o.traceId } : { kind: 'error' };
}

/**
 * 수령 방식 고르기(d5 §5.15 ④). 부가 상품(pass)은 수령 방식이 없다.
 * 현장 수령 시간대(계약 pickupSlots)는 끝난 시간대를 서버가 빼고 주며, 티켓 소지자 전용 시간대는 연결 티켓이 있을 때만 보인다.
 * 시간대가 있으면 '현장 수령' 한 줄 대신 그 시간대들을 고른다(주문에는 pickupSlotId가 꼭 필요하다).
 */
export function pickupOptionsOf(p: ShopProductDetailView, ownsLinkedEvent: boolean): PickupOption[] {
  if (p.delivery === 'pass') return [];
  const opts: PickupOption[] = [];
  if (p.delivery === 'ship-only' || p.delivery === 'ship-or-site') {
    opts.push({ value: 'ship', label: '택배 배송', description: '배송지는 주문서에서 입력합니다' });
  }
  if (p.delivery === 'site-only' || p.delivery === 'ship-or-site') {
    const slots = p.pickupSlots.filter((s) => !s.ticketHoldersOnly || ownsLinkedEvent);
    if (slots.length === 0) opts.push({ value: 'site', label: '현장 수령', description: '수령 시간대는 주문서에서 고릅니다' });
    for (const slot of slots) {
      const start = parseTime(slot.startsAt);
      const end = parseTime(slot.endsAt);
      if (start === undefined || end === undefined) continue;
      opts.push({
        value: `slot:${slot.pickupSlotId}`,
        label: `${dateTimeText(start)} ~ ${timeText(end)}`,
        description: slot.ticketHoldersOnly ? '티켓 소지자 전용 수령 시간대' : '현장 수령 시간대',
      });
    }
  }
  return opts;
}

/** '판매 기간 11/1(토) 12:00 ~ 11/20(금) 23:59'(한쪽만 있으면 그 한쪽으로 쓴다) */
export function salePeriodTextOf(p: Pick<ShopProductDetailView, 'saleStartsAt' | 'saleEndsAt'>): string | undefined {
  const start = parseTime(p.saleStartsAt);
  const end = parseTime(p.saleEndsAt);
  if (start !== undefined && end !== undefined) return `판매 기간 ${dateTimeText(start)} ~ ${dateTimeText(end)}`;
  if (end !== undefined) return `${dateTimeText(end)}까지 판매`;
  if (start !== undefined) return `${dateTimeText(start)}부터 판매`;
  return undefined;
}

/** 현장 수령 안내 한 시간대 */
export interface PickupGuideSlot {
  id: string;
  /** '12/18(금) 19:30 ~ 21:30' */
  timeText: string;
  ticketHoldersOnly: boolean;
}

/** 현장 수령 안내 한 회차: 공연장·공연 일시·수령 시간대 */
export interface PickupGuideEvent {
  eventId: string;
  title?: string;
  placeName?: string;
  placeAddress?: string;
  startsAtText?: string;
  slots: PickupGuideSlot[];
}

export interface PickupGuide {
  hasPickup: boolean;
  events: PickupGuideEvent[];
}

/**
 * 상세의 현장 수령 안내(SCR-015). 현장 수령이 되는 상품만 공연별로 공연장·공연 일시·수령 시간대를 묶는다.
 * 상품 응답의 pickupSlots와 서버가 getEvent로 읽어 붙인 pickupEvents를 합친다. 없으면 화면이 일반 안내만 보인다.
 */
export function pickupGuideOf(p: ShopProductDetailView): PickupGuide {
  const hasPickup = p.delivery === 'site-only' || p.delivery === 'ship-or-site';
  if (!hasPickup) return { hasPickup: false, events: [] };
  const byId = new Map<string, PickupGuideEvent>();
  const ensure = (eventId: string): PickupGuideEvent => {
    let event = byId.get(eventId);
    if (!event) {
      event = { eventId, slots: [] };
      byId.set(eventId, event);
    }
    return event;
  };
  for (const info of p.pickupEvents ?? []) {
    const event = ensure(info.eventId);
    if (info.title) event.title = info.title;
    if (info.placeName) event.placeName = info.placeName;
    if (info.placeAddress) event.placeAddress = info.placeAddress;
    const startsAt = parseTime(info.startsAt);
    if (startsAt !== undefined) event.startsAtText = dateTimeText(startsAt);
  }
  for (const slot of p.pickupSlots) {
    const start = parseTime(slot.startsAt);
    const end = parseTime(slot.endsAt);
    if (start === undefined || end === undefined) continue;
    const eventId = slot.eventId ?? p.performanceId ?? '';
    ensure(eventId).slots.push({
      id: slot.pickupSlotId,
      timeText: `${dateTimeText(start)} ~ ${timeText(end)}`,
      ticketHoldersOnly: slot.ticketHoldersOnly === true,
    });
  }
  return { hasPickup: true, events: [...byId.values()] };
}

/** 연결 회차의 공연 상세 주소(없으면 undefined) */
export function linkedEventHrefOf(p: Pick<ShopProductDetailView, 'performanceId'>): string | undefined {
  return p.performanceId ? `/events/${encodeURIComponent(p.performanceId)}` : undefined;
}
