// 팬 굿즈 상품 목록·상세 유스케이스(openapi listShopProducts·getShopProduct, FR-015, SCR-015).
// 게시(PUBLISHED)한 상품만 주고, 판매 기간·재고로 계약의 saleStatus를 계산한다. DRAFT·HIDDEN·없는 상품은 같은 404다.
// 상세는 끝난 현장 수령 시간대를 빼고, 판매자 신원정보가 다 찼을 때만 seller를 싣는다.
import { ProblemError, type Clock } from '@peaket/platform';
import type { PublicProductFilter, PublicProductStore } from '../domain/ports.js';
import type { PickupSlotRecord } from '../domain/merch-order.js';
import { detailOf, summaryOf, type PublicPickupSlot, type ShopProductDetailView, type ShopProductSummaryView } from '../domain/shop-product.js';

/** 상세가 읽는 수령 시간대(ShopOrderStore의 좁은 부분) */
export interface PickupSlotReader {
  pickupSlotsOf(productIds: readonly string[]): Promise<PickupSlotRecord[]>;
}

export interface ShopProductsDeps {
  readonly store: PublicProductStore;
  readonly pickup: PickupSlotReader;
  readonly clock: Clock;
}

export interface ShopProductPageView {
  items: ShopProductSummaryView[];
  nextCursor: string | null;
}

const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });

export class ShopProducts {
  constructor(private readonly d: ShopProductsDeps) {}

  async list(filter: PublicProductFilter): Promise<ShopProductPageView> {
    const page = await this.d.store.listPublic(filter);
    const now = new Date(this.d.clock.now());
    return { items: page.items.map((r) => summaryOf(r, now)), nextCursor: page.nextCursor };
  }

  async get(productId: string): Promise<ShopProductDetailView> {
    const id = productId.toLowerCase();
    const found = await this.d.store.findPublic(id);
    if (!found) throw notFound();
    const now = new Date(this.d.clock.now());
    const slots = await this.d.pickup.pickupSlotsOf([found.product.productId]);
    return detailOf(found, now, openPickupSlots(slots, now));
  }
}

/** 끝난 시간대는 뺀다(계약 pickupSlots: "끝난 시간대는 뺀다"). 시작이 이른 순서다 */
export function openPickupSlots(slots: readonly PickupSlotRecord[], now: Date): PublicPickupSlot[] {
  return slots
    .filter((s) => s.endsAt.getTime() > now.getTime())
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.slotId.localeCompare(b.slotId))
    .map((s) => ({
      pickupSlotId: s.slotId,
      eventId: s.eventId,
      startsAt: s.startsAt.toISOString(),
      endsAt: s.endsAt.toISOString(),
      ticketHoldersOnly: s.ticketHoldersOnly,
    }));
}
