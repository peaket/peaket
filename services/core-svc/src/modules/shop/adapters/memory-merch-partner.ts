// 파트너 배송·반품 처리 메모리 저장소(단위·HTTP 시험과 개발). MemoryShopOrderStore의 주문·항목 표를 그대로 읽고 고친다.
// 자바스크립트 한 덩이 안에서는 끼어들 수 없어 행 잠금과 같은 효과다. 판(version)은 항목에 두고 파트너 쓰기가 1씩 올린다.
// 멱등 기록은 (계정, 작업, 키) → (지문, 결과 참조 JSON)이고, 결과 참조에는 처음 응답을 그대로 담아 같은 응답을 돌려준다.
import { timingSafeEqual } from 'node:crypto';
import { idempotencyKeyReused, type IdempotencyRequest } from '@peaket/platform';
import { assertArrivalConfirmationAllowed, assertArrivalRejectionAllowed, assertReturnShipmentAllowed, assertShipmentAllowed, legacyOrderNumberOf, merchItemStateConflict, orderNotFound } from '../domain/merch-order.js';
import type { DeliveryAccessEvent, DeliveryExportedEvent, DeliveryViewedEvent } from '../domain/merch-delivery-access.js';
import type {
  DeliveryView,
  ItemRefund,
  OrderShipmentOutcome,
  OrderShipmentWrite,
  PartnerItemFilter,
  PartnerItemPage,
  PartnerItemRow,
  PartnerItemState,
  PartnerPickupResult,
  PartnerShipmentOutcome,
  PartnerStats,
  PartnerStatsQuery,
  ShipmentImportResult,
  ShipmentImportRow,
  ShipmentWrite,
  ShippableItem,
  TrackingWrite,
} from '../domain/merch-partner.js';
import { blocksReturnRejection, deliveryViewOf, judgeOrderShipment, optionSummaryOf, planShipmentImport, storedTracking, TRACKING_REUSE_MS, trackingPartsOf, versionOf } from '../domain/merch-partner.js';
import type { MerchPartnerStore } from '../domain/merch-partner-ports.js';
import { deliveryAccessOutboxRow } from './delivery-access-outbox.js';
import type { MemoryShopOrderStore } from './memory-merch-orders.js';

interface IdempotentRecord {
  hash: Buffer;
  resultRef: string;
}

const encodeItemCursor = (row: PartnerItemRow): string => Buffer.from(`${row.orderedAt.getTime()}:${row.item.itemId}`).toString('base64url');
const decodeItemCursor = (c: string): { at: number; id: string } | undefined => {
  try {
    const [at, id] = Buffer.from(c, 'base64url').toString('utf8').split(':');
    const t = Number(at);
    return Number.isSafeInteger(t) && id ? { at: t, id } : undefined;
  } catch {
    return undefined;
  }
};
const encodeStatsCursor = (row: { orderCount: number; productId: string }): string => Buffer.from(`${row.orderCount}:${row.productId}`).toString('base64url');
const decodeStatsCursor = (c: string): { count: number; id: string } | undefined => {
  try {
    const [count, id] = Buffer.from(c, 'base64url').toString('utf8').split(':');
    const n = Number(count);
    return Number.isSafeInteger(n) && id ? { count: n, id } : undefined;
  } catch {
    return undefined;
  }
};

type StoredItem = PartnerItemRow['item'];
type StoredOrder = MemoryShopOrderStore['orders'] extends Map<string, infer O> ? O : never;

const orderNumberOf = (order: StoredOrder): string => order.orderNumber || legacyOrderNumberOf(order.orderId);

const partnerRowOf = (item: StoredItem, order: StoredOrder, refunds: readonly (ItemRefund & { itemIds: readonly string[] })[]): PartnerItemRow => ({
  item,
  orderNumber: orderNumberOf(order),
  version: versionOf(item),
  orderedAt: order.orderedAt,
  escrow: order.escrow,
  recipientName: order.recipientName,
  recipientPhone: order.recipientPhone,
  deliveryAddress: order.deliveryAddress,
  refunds: refunds.filter((r) => r.itemIds.includes(item.itemId)),
});

/** 이 판매자의 결제된 주문 항목이면서 고른 조건에 맞는가(커서는 따로 본다) */
function matchesFilter(item: StoredItem, order: StoredOrder, q: PartnerItemFilter): boolean {
  if (order.promoterId !== q.promoterId || order.status !== 'PAID') return false;
  if (item.promoterId !== q.promoterId) return false;
  if (q.status !== undefined && !q.status.includes(item.status)) return false;
  if (q.fulfillment !== undefined && item.fulfillment !== q.fulfillment) return false;
  if (q.productId !== undefined && item.productId !== q.productId) return false;
  if (q.orderNumber !== undefined && orderNumberOf(order) !== q.orderNumber) return false;
  const at = order.orderedAt.getTime();
  if (q.fromMs !== undefined && at < q.fromMs) return false;
  if (q.toMsExclusive !== undefined && at >= q.toMsExclusive) return false;
  return true;
}

/** 주문 시각·항목 ID 내림차순에서 커서 다음에 오는가 */
const isAfterCursor = (row: PartnerItemRow, after: { at: number; id: string }): boolean => {
  const at = row.orderedAt.getTime();
  return at < after.at || (at === after.at && row.item.itemId < after.id);
};

const hashOf = (bytes: Uint8Array): Buffer => Buffer.from(bytes);

export class MemoryMerchPartnerStore implements MerchPartnerStore {
  /** 멱등 기록(시험이 보도록 공개) */
  readonly idempotency = new Map<string, IdempotentRecord>();
  /** 회차 → 공연과 그 판매자(운영은 event 표를 읽는다) */
  readonly productionOfEvent = new Map<string, { productionId: string; promoterId: string }>();
  /** 바뀐 항목 수(시험이 '다시 온 요청은 쓰지 않는다'를 본다) */
  writes = 0;
  /** 접속기록 Outbox의 대역 */
  readonly accesses: DeliveryAccessEvent[] = [];
  /** 시험이 Outbox 쓰기 실패를 흉내 낸다 */
  failNextAccess: Error | undefined;

  constructor(private readonly orders: MemoryShopOrderStore) {}

  #rowOf(itemId: string): PartnerItemRow | undefined {
    const item = this.orders.items.get(itemId);
    if (!item) return undefined;
    const order = this.orders.orders.get(item.orderId);
    if (!order || order.status !== 'PAID') return undefined;
    return partnerRowOf(item, order, [...this.orders.refunds.values()]);
  }

  /** 이 판매자의 결제된 주문에 든 항목 */
  #paidItemOf(itemId: string, promoterId: string) {
    const item = this.orders.items.get(itemId);
    if (!item || item.promoterId !== promoterId) return undefined;
    const order = this.orders.orders.get(item.orderId);
    return order && order.promoterId === promoterId && order.status === 'PAID' ? item : undefined;
  }

  #state(itemId: string): PartnerItemState {
    const row = this.#rowOf(itemId)!;
    const tracking = trackingPartsOf(row.item.trackingNo);
    return {
      itemId: row.item.itemId,
      orderId: row.item.orderId,
      version: row.version,
      status: row.item.status,
      trackingCarrier: tracking.carrier,
      trackingNo: tracking.number,
      returnReceivedAt: row.item.returnReceivedAt?.toISOString() ?? null,
    };
  }

  #idemKey(once: IdempotencyRequest): string {
    return `${once.accountRef}|${once.operation}|${once.key}`;
  }

  /** 다른 지문이면 422, 처음 온 요청이면 undefined */
  #replay<T>(once: IdempotencyRequest): T | undefined {
    const seen = this.idempotency.get(this.#idemKey(once));
    if (!seen) return undefined;
    const hash = hashOf(once.requestHash);
    if (seen.hash.length !== hash.length || !timingSafeEqual(seen.hash, hash)) throw idempotencyKeyReused();
    return JSON.parse(seen.resultRef) as T;
  }

  #remember(once: IdempotencyRequest, value: unknown): void {
    this.idempotency.set(this.#idemKey(once), { hash: hashOf(once.requestHash), resultRef: JSON.stringify(value) });
  }

  async itemPage(q: PartnerItemFilter): Promise<PartnerItemPage> {
    const after = q.cursor === undefined ? undefined : decodeItemCursor(q.cursor);
    const rows = [...this.orders.items.values()]
      .flatMap((item) => {
        const order = this.orders.orders.get(item.orderId);
        if (!order || !matchesFilter(item, order, q)) return [];
        const row = partnerRowOf(item, order, [...this.orders.refunds.values()]);
        return after === undefined || isAfterCursor(row, after) ? [row] : [];
      })
      // 커서와 같은 차례(DB 저장소와 같다): 주문 시각도 항목 ID도 내림차순
      .sort((a, b) => b.orderedAt.getTime() - a.orderedAt.getTime() || (a.item.itemId < b.item.itemId ? 1 : -1));
    const items = rows.slice(0, q.limit);
    return { items, nextCursor: rows.length > q.limit && items.length > 0 ? encodeItemCursor(items[items.length - 1]!) : null };
  }

  #isOfProduction(eventId: string | null, productionId: string, promoterId: string): boolean {
    const linked = eventId === null ? undefined : this.productionOfEvent.get(eventId);
    return linked?.productionId === productionId && linked.promoterId === promoterId;
  }

  async stats(q: PartnerStatsQuery): Promise<PartnerStats> {
    const candidates = [...this.orders.orders.values()].filter(
      (o) =>
        o.promoterId === q.promoterId &&
        o.status === 'PAID' &&
        o.fulfillment !== 'WALLET' &&
        o.orderedAt.getTime() >= q.fromMs &&
        o.orderedAt.getTime() < q.toMsExclusive &&
        (q.linkedProductionId === undefined || this.#isOfProduction(o.eventId, q.linkedProductionId, q.promoterId)),
    );
    const candidateIds = new Set(candidates.map((o) => o.orderId));
    // 대상은 굿즈(ticket_linked 거짓) 항목이 있는 주문이다. 부가 상품만 있는 주문은 세지 않는다(openapi [가정])
    const items = [...this.orders.items.values()].filter((i) => candidateIds.has(i.orderId) && i.promoterId === q.promoterId && !i.ticketLinked);
    const orderIds = new Set(items.map((i) => i.orderId));
    const goodsOrders = candidates.filter((o) => orderIds.has(o.orderId));
    const alive = (s: string) => s !== 'CANCELLED' && s !== 'REFUNDED';
    const totals = {
      orderCount: goodsOrders.length,
      quantity: items.reduce((s, i) => s + (alive(i.status) ? i.quantity : 0), 0),
      deliveryOrderCount: goodsOrders.filter((o) => o.fulfillment === 'DELIVERY').length,
      pickupOrderCount: goodsOrders.filter((o) => o.fulfillment === 'PICKUP').length,
      cancelReturnCount: items.reduce((s, i) => s + (alive(i.status) ? 0 : 1) + (i.returnReceivedAt ? 1 : 0), 0),
    };
    const daily = new Map<string, Set<string>>();
    for (const o of goodsOrders) {
      const date = new Date(o.orderedAt.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const set = daily.get(date) ?? new Set<string>();
      set.add(o.orderId);
      daily.set(date, set);
    }
    const byProduct = new Map<string, PartnerStats['items'][number] & { orders: Set<string> }>();
    for (const i of items) {
      const row = byProduct.get(i.productId) ?? {
        productId: i.productId,
        productName: i.productName,
        orderCount: 0,
        quantity: 0,
        deliveryQuantity: 0,
        pickupQuantity: 0,
        cancelCount: 0,
        returnCount: 0,
        orders: new Set<string>(),
      };
      row.productName = i.productName;
      row.orders.add(i.orderId);
      if (alive(i.status)) {
        row.quantity += i.quantity;
        if (i.fulfillment === 'DELIVERY') row.deliveryQuantity += i.quantity;
        if (i.fulfillment === 'PICKUP') row.pickupQuantity += i.quantity;
      } else {
        row.cancelCount += 1;
      }
      if (i.returnReceivedAt) row.returnCount += 1;
      byProduct.set(i.productId, row);
    }
    const all = [...byProduct.values()]
      .map(({ orders, ...row }) => ({ ...row, orderCount: orders.size }))
      .sort((a, b) => b.orderCount - a.orderCount || a.productId.localeCompare(b.productId));
    const after = q.cursor === undefined ? undefined : decodeStatsCursor(q.cursor);
    const rest = after === undefined ? all : all.filter((r) => r.orderCount < after.count || (r.orderCount === after.count && r.productId > after.id));
    const page = rest.slice(0, q.limit);
    return {
      totals,
      daily: [...daily.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, ids]) => ({ date, orderCount: ids.size })),
      items: page.map(({ productName, ...r }) => ({ ...r, productName })),
      nextCursor: rest.length > q.limit && page.length > 0 ? encodeStatsCursor(page[page.length - 1]!) : null,
    };
  }

  async viewDelivery(q: { promoterId: string; orderId: string; nowMs: number }, access: DeliveryViewedEvent): Promise<DeliveryView> {
    const order = this.orders.orders.get(q.orderId);
    const items = [...this.orders.items.values()].filter((i) => i.orderId === q.orderId);
    const view = deliveryViewOf(order?.promoterId === q.promoterId ? { ...order, items } : undefined, q.nowMs);
    if (view.kind === 'found') this.#recordAccess(access);
    return view;
  }

  async recordExport(access: DeliveryExportedEvent): Promise<void> {
    this.#recordAccess(access);
  }

  /** CS에 요청한 분쟁 건(운영은 Outbox 사건) */
  readonly disputes: string[] = [];

  #recordAccess(access: DeliveryAccessEvent): void {
    const failure = this.failNextAccess;
    this.failNextAccess = undefined;
    if (failure !== undefined) throw failure;
    // 운영과 같은 계약 검사를 지난다
    deliveryAccessOutboxRow(access);
    this.accesses.push(access);
  }

  async setShipment(i: ShipmentWrite): Promise<PartnerShipmentOutcome> {
    const item = this.#paidItemOf(i.itemId, i.promoterId);
    if (!item) return { kind: 'not-found' };
    try {
      assertShipmentAllowed(item);
    } catch {
      return { kind: 'state-conflict' };
    }
    if (i.expectedVersion !== undefined && versionOf(item) !== i.expectedVersion) return { kind: 'version-mismatch' };
    item.trackingNo = storedTracking(i.carrier, i.trackingNo);
    if (item.shippedAt === null || item.shippedAt === undefined) item.shippedAt = new Date(i.nowMs);
    if (item.status === 'READY') item.status = 'SHIPPED';
    item.version = versionOf(item) + 1;
    this.writes++;
    return { kind: 'updated', state: this.#state(item.itemId) };
  }

  /** 이 판매자의 결제된 주문에 든 항목(송장 판정용) */
  #shippable(promoterId: string): (ShippableItem & { version: number; shippedAt: Date | null })[] {
    return [...this.orders.items.keys()].sort().flatMap((itemId) => {
      const item = this.#paidItemOf(itemId, promoterId);
      if (!item) return [];
      const { orderNumber, version } = this.#rowOf(itemId)!;
      return [{ itemId, orderId: item.orderId, orderNumber, fulfillment: item.fulfillment, status: item.status, tracking: item.trackingNo ?? null, version, shippedAt: item.shippedAt ?? null }];
    });
  }

  #writeTracking(writes: readonly TrackingWrite[], nowMs: number): void {
    for (const { itemId, tracking } of writes) {
      const item = this.orders.items.get(itemId)!;
      item.trackingNo = tracking;
      item.shippedAt ??= new Date(nowMs);
      if (item.status === 'READY') item.status = 'SHIPPED';
      item.version = versionOf(item) + 1;
      this.writes++;
    }
  }

  async setOrderShipment(i: OrderShipmentWrite): Promise<OrderShipmentOutcome> {
    const all = this.#shippable(i.promoterId);
    const judged = judgeOrderShipment(all.filter((x) => x.orderId === i.orderId), i);
    if (judged !== 'write' && judged !== 'unchanged') return { kind: judged };
    const itemIds = i.items.map((x) => x.itemId).sort();
    if (judged === 'write') {
      const tracking = storedTracking(i.carrier, i.trackingNo);
      const usedBy = all.find((x) => x.orderId !== i.orderId && x.tracking === tracking && x.shippedAt !== null && x.shippedAt.getTime() >= i.nowMs - TRACKING_REUSE_MS);
      if (usedBy !== undefined && !i.sharedBox) return { kind: 'tracking-in-use', orderNumber: usedBy.orderNumber };
      this.#writeTracking(itemIds.map((itemId) => ({ itemId, orderId: i.orderId, tracking })), i.nowMs);
    }
    return { kind: 'updated', items: itemIds.map((itemId) => this.#state(itemId)) };
  }

  async setReturnShipment(i: ShipmentWrite): Promise<PartnerShipmentOutcome> {
    const item = this.#paidItemOf(i.itemId, i.promoterId);
    if (!item) return { kind: 'not-found' };
    try {
      assertReturnShipmentAllowed(item);
    } catch {
      return { kind: 'state-conflict' };
    }
    if (i.expectedVersion !== undefined && versionOf(item) !== i.expectedVersion) return { kind: 'version-mismatch' };
    for (const x of this.orders.items.values()) {
      if (x.orderId !== item.orderId || x.status !== 'RETURN_REQUESTED' || x.returnRequestedAt?.getTime() !== item.returnRequestedAt?.getTime()) continue;
      x.returnTrackingNo = storedTracking(i.carrier, i.trackingNo);
      x.version = versionOf(x) + 1;
    }
    this.writes++;
    return { kind: 'updated', state: this.#state(item.itemId) };
  }

  async receiveArrival(once: IdempotencyRequest, i: { promoterId: string; itemId: string; buyerPaidShipping?: boolean; nowMs: number }): Promise<PartnerItemState> {
    const replay = this.#replay<PartnerItemState>(once);
    if (replay !== undefined) return replay;
    const item = this.#paidItemOf(i.itemId, i.promoterId);
    if (!item) throw orderNotFound();
    assertArrivalConfirmationAllowed(item);
    if (i.buyerPaidShipping) for (const x of this.orders.items.values()) if (x.orderId === item.orderId && x.returnRequestedAt?.getTime() === item.returnRequestedAt?.getTime()) x.returnFee = 0;
    item.status = 'RETURN_RECEIVED';
    item.returnReceivedAt = new Date(i.nowMs);
    item.version = versionOf(item) + 1;
    this.writes++;
    const state = this.#state(item.itemId);
    this.#remember(once, state);
    return state;
  }

  async rejectArrival(
    once: IdempotencyRequest,
    i: { promoterId: string; itemId: string; reasonCode: 'DAMAGED_BY_BUYER' | 'VALUE_LOST_BY_USE'; evidence: string; nowMs: number },
  ): Promise<PartnerItemState> {
    const replay = this.#replay<PartnerItemState>(once);
    if (replay !== undefined) return replay;
    const item = this.#paidItemOf(i.itemId, i.promoterId);
    if (!item) throw orderNotFound();
    const refundStarted = [...this.orders.refunds.values()].some((r) => r.itemIds.includes(i.itemId) && blocksReturnRejection(r));
    assertArrivalRejectionAllowed(item, refundStarted || !!item.returnAcceptedAt);
    item.status = 'DISPUTED';
    // RETURN_REQUESTED에서 바로 거절해도 도착 확인(I11)을 지난 것으로 본다(openapi arrival-rejection 설명)
    if (item.returnReceivedAt === null || item.returnReceivedAt === undefined) item.returnReceivedAt = new Date(i.nowMs);
    item.rejectReason = JSON.stringify({ reasonCode: i.reasonCode, evidence: i.evidence, rejectedAt: new Date(i.nowMs).toISOString() });
    this.disputes.push(i.itemId);
    item.version = versionOf(item) + 1;
    this.writes++;
    const state = this.#state(item.itemId);
    this.#remember(once, state);
    return state;
  }

  async pickup(once: IdempotencyRequest, i: { promoterId: string; orderId: string; nowMs: number }): Promise<PartnerPickupResult> {
    const replay = this.#replay<PartnerPickupResult>(once);
    if (replay !== undefined) return replay;
    const order = this.orders.orders.get(i.orderId);
    if (!order || order.promoterId !== i.promoterId || order.fulfillment !== 'PICKUP') throw orderNotFound();
    const all = [...this.orders.items.values()].filter((x) => x.orderId === order.orderId && x.fulfillment === 'PICKUP').sort((a, b) => a.itemId.localeCompare(b.itemId));
    if (all.length === 0) throw orderNotFound();
    if (order.status !== 'PAID') throw merchItemStateConflict();
    // 취소·환급된 항목은 교환권 대상이 아니다. 남은 항목이 모두 이미 수령됐으면 409다
    const items = all.filter((x) => x.status !== 'CANCELLED' && x.status !== 'REFUNDED');
    if (items.length === 0) throw merchItemStateConflict();
    if (!items.some((x) => x.status === 'READY')) throw merchItemStateConflict();
    if (items.some((x) => x.status !== 'READY' && x.status !== 'PICKED_UP')) throw merchItemStateConflict();
    for (const item of items) {
      if (item.status !== 'READY') continue;
      item.status = 'PICKED_UP';
      item.pickedUpAt = new Date(i.nowMs);
      item.version = versionOf(item) + 1;
      this.writes++;
    }
    const result: PartnerPickupResult = {
      orderId: order.orderId,
      pickedUpAt: new Date(i.nowMs).toISOString(),
      items: items.map((x) => ({ itemId: x.itemId, productName: x.productName, optionSummary: optionSummaryOf(x), quantity: x.quantity, status: 'PICKED_UP' as const })),
    };
    this.#remember(once, result);
    return result;
  }

  async importShipments(once: IdempotencyRequest, i: { promoterId: string; rows: readonly ShipmentImportRow[]; nowMs: number }): Promise<ShipmentImportResult> {
    const replay = this.#replay<ShipmentImportResult>(once);
    if (replay !== undefined) return replay;
    const { result, writes } = planShipmentImport(i.rows, this.#shippable(i.promoterId));
    this.#writeTracking(writes, i.nowMs);
    this.#remember(once, result);
    return result;
  }

  async previewShipments(i: { promoterId: string; rows: readonly ShipmentImportRow[] }): Promise<ShipmentImportResult> {
    return planShipmentImport(i.rows, this.#shippable(i.promoterId)).result;
  }
}
