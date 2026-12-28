// 파트너 배송·반품 처리 유스케이스(SCR-023, FR-024·064, POL-016·023·037, BUILD_ORDER BAT-610 잔여).
// 테넌트는 인증 가드가 준 promoterId만 쓰고, 남의 주문·항목은 없는 것과 같은 404다.
// 금액은 세지 않고 주문 행의 수량·상태만 센다(화면 계약 PartnerMerchOrderStatsPage에 금액 칸이 없다).
import { type Clock, type IdempotencyRequest, uuidv7 } from '@peaket/platform';
import type { MerchItemStatus } from '../domain/merch.js';
import { deliveryExportTooLarge, deliveryRetentionEnded, isReturnRejectable, merchItemStateConflict, orderNotFound, preconditionFailed, preconditionRequired, reauthRequired, reauthUnavailable, trackingNumberInUse, voucherUnavailable } from '../domain/merch-order.js';
import { deliveryExportedEvent, deliveryViewedEvent } from '../domain/merch-delivery-access.js';
import {
  deliveryRetentionOf,
  itemRangeOf,
  optionSummaryOf,
  parseShipmentCsv,
  recipientOf,
  statsRangeOf,
  trackingPartsOf,
  voucherOrderIdOf,
  type PartnerDeliveryAddress,
  type PartnerItemRow,
  type PartnerItemState,
  type PartnerPickupResult,
  type PartnerShipmentOutcome,
  type PartnerStats,
  type ShipmentImportResult,
  type ShipmentWrite,
  blocksReturnRejection,
  returnRefundOf,
} from '../domain/merch-partner.js';
import { EXPORT_PAGE_ROWS, type ExportFile, MAX_EXPORT_ROWS } from '../domain/export-file.js';
import { type DeliveryExportFormat, deliveryExportWriter } from './merch-partner-export.js';
import type { MerchPartnerExportReauth, MerchPartnerStore } from '../domain/merch-partner-ports.js';
import { ReauthUnavailable } from '../domain/merch-ports.js';
import type { ShopLogger } from './shop-signals.js';
import { silentShopLogger } from './shop-signals.js';

export interface MerchPartnerDeps {
  store: MerchPartnerStore;
  clock: Clock;
  logger?: ShopLogger;
  /** 교환권 HMAC 열쇠. 없으면 현장 수령 확인이 503 */
  voucherKey?: string | undefined;
  /** 명단 내려받기 재인증. 없으면 늘 403 */
  reauth?: MerchPartnerExportReauth | undefined;
}

export interface MerchPartnerActor {
  accountId: string;
  sessionId: string;
  role: string;
  /** 접속기록용 클라이언트 IP 원문 */
  clientIp: string;
}

export interface PartnerItemsQuery {
  status?: readonly string[] | undefined;
  fulfillment?: 'DELIVERY' | 'PICKUP' | 'WALLET' | undefined;
  productId?: string | undefined;
  orderNumber?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  cursor?: string | undefined;
  limit: number;
}

export interface PartnerStatsQueryInput {
  from?: string | undefined;
  to?: string | undefined;
  linkedProductionId?: string | undefined;
  cursor?: string | undefined;
  limit: number;
}

export interface DeliveryExportInput {
  reason: string;
  format: DeliveryExportFormat;
  status?: readonly string[] | undefined;
  productId?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
}

export class MerchPartner {
  readonly #log: ShopLogger;

  constructor(private readonly d: MerchPartnerDeps) {
    this.#log = d.logger ?? silentShopLogger;
  }

  /** 통계(개인정보 없음). 기간은 KST 날짜이고 없으면 최근 30일, 92일을 넘으면 400 */
  async stats(promoterId: string, q: PartnerStatsQueryInput): Promise<PartnerStats> {
    const nowMs = this.d.clock.now();
    const range = statsRangeOf({ ...(q.from === undefined ? {} : { from: q.from }), ...(q.to === undefined ? {} : { to: q.to }) }, nowMs);
    return this.d.store.stats({
      promoterId,
      ...range,
      ...(q.linkedProductionId === undefined ? {} : { linkedProductionId: q.linkedProductionId.toLowerCase() }),
      ...(q.cursor === undefined ? {} : { cursor: q.cursor }),
      limit: q.limit,
    });
  }

  /** 배송·반품 처리 목록. 받는 분은 가린 값만 싣고 주소는 싣지 않는다 */
  async items(promoterId: string, q: PartnerItemsQuery) {
    const nowMs = this.d.clock.now();
    const range = itemRangeOf({ ...(q.from === undefined ? {} : { from: q.from }), ...(q.to === undefined ? {} : { to: q.to }) });
    const page = await this.d.store.itemPage({
      promoterId,
      ...(q.status === undefined || q.status.length === 0 ? {} : { status: q.status as MerchItemStatus[] }),
      ...(q.fulfillment === undefined ? {} : { fulfillment: q.fulfillment }),
      ...(q.productId === undefined ? {} : { productId: q.productId.toLowerCase() }),
      ...(q.orderNumber === undefined ? {} : { orderNumber: q.orderNumber }),
      ...range,
      ...(q.cursor === undefined ? {} : { cursor: q.cursor }),
      limit: q.limit,
    });
    return { items: page.items.map((row) => itemViewOf(row, nowMs)), nextCursor: page.nextCursor };
  }

  /**
   * 주문 하나의 배송지 원문. 볼 때마다 접속기록이 남고, 남기지 못하면 배송지를 주지 않는다(ADR-0531).
   * @throws ShopProblem 404 not-found(까닭을 가르지 않는다) · 410 retention-ended
   */
  async delivery(promoterId: string, actor: MerchPartnerActor, orderId: string): Promise<PartnerDeliveryAddress> {
    const nowMs = this.d.clock.now();
    const id = orderId.toLowerCase();
    const access = deliveryViewedEvent({ eventKey: uuidv7(this.d.clock), promoterId, accessor: actor, nowMs }, id);
    const view = await this.d.store.viewDelivery({ promoterId, orderId: id, nowMs }, access);
    if (view.kind === 'not-found') throw orderNotFound();
    if (view.kind === 'ended') throw deliveryRetentionEnded();
    return view.address;
  }

  /** 송장 등록·고치기(If-Match 필수). 없는 항목·남의 항목 404, 잘못된 상태 409, 판이 다르면 412 */
  async shipment(promoterId: string, itemId: string, body: { carrier: string; trackingNo: string }, ifMatch: string | undefined): Promise<PartnerItemState> {
    return this.#writeShipment((w) => this.d.store.setShipment(w), promoterId, itemId, body, ifMatch);
  }

  /**
   * 한 상자의 송장을 주문의 상품 여럿에 한 번에 등록·고치기(ADR-0649).
   * @throws ShopProblem 404 not-found · 409 merch-item-state-conflict, merch-tracking-number-in-use · 412 precondition-failed
   */
  async orderShipment(
    promoterId: string,
    orderId: string,
    body: { carrier: string; trackingNo: string; items: readonly { itemId: string; version: number }[]; sharedBox: boolean },
  ): Promise<{ orderId: string; items: PartnerItemState[] }> {
    const id = orderId.toLowerCase();
    const items = body.items.map((i) => ({ itemId: i.itemId.toLowerCase(), version: i.version }));
    const out = await this.d.store.setOrderShipment({ promoterId, orderId: id, carrier: body.carrier, trackingNo: body.trackingNo, items, sharedBox: body.sharedBox, nowMs: this.d.clock.now() });
    switch (out.kind) {
      case 'updated':
        return { orderId: id, items: out.items };
      case 'not-found':
        throw orderNotFound();
      case 'state-conflict':
        throw merchItemStateConflict();
      case 'version-mismatch':
        throw preconditionFailed();
      case 'tracking-in-use':
        throw trackingNumberInUse(out.orderNumber);
    }
  }

  /** 반품 송장 등록·고치기(If-Match 필수). 답은 shipment와 같다 */
  async returnShipment(promoterId: string, itemId: string, body: { carrier: string; trackingNo: string }, ifMatch: string | undefined): Promise<PartnerItemState> {
    return this.#writeShipment((w) => this.d.store.setReturnShipment(w), promoterId, itemId, body, ifMatch);
  }

  async #writeShipment(
    write: (w: ShipmentWrite) => Promise<PartnerShipmentOutcome>,
    promoterId: string,
    itemId: string,
    body: { carrier: string; trackingNo: string },
    ifMatch: string | undefined,
  ): Promise<PartnerItemState> {
    if (ifMatch === undefined) throw preconditionRequired();
    const expectedVersion = versionFromIfMatch(ifMatch);
    if (expectedVersion === undefined) throw preconditionFailed();
    const out = await write({ promoterId, itemId: itemId.toLowerCase(), carrier: body.carrier, trackingNo: body.trackingNo, expectedVersion, nowMs: this.d.clock.now() });
    if (out.kind === 'not-found') throw orderNotFound();
    if (out.kind === 'state-conflict') throw merchItemStateConflict();
    if (out.kind === 'version-mismatch') throw preconditionFailed();
    return out.state;
  }

  /** 반품 도착 확인(I11). 반품 요청 상태가 아니거나 부가 상품이면 409 */
  async confirmArrival(promoterId: string, itemId: string, body: { buyerPaidShipping: boolean }, once: IdempotencyRequest): Promise<PartnerItemState> {
    return this.d.store.receiveArrival(once, { promoterId, itemId: itemId.toLowerCase(), buyerPaidShipping: body.buyerPaidShipping, nowMs: this.d.clock.now() });
  }

  /** 반품 거절(I13, DISPUTED). 거절할 수 있는 상태가 아니거나 환급이 시작됐으면 409 */
  async rejectArrival(
    promoterId: string,
    itemId: string,
    body: { reasonCode: 'DAMAGED_BY_BUYER' | 'VALUE_LOST_BY_USE'; evidence: string },
    once: IdempotencyRequest,
  ): Promise<PartnerItemState> {
    return this.d.store.rejectArrival(once, { promoterId, itemId: itemId.toLowerCase(), reasonCode: body.reasonCode, evidence: body.evidence, nowMs: this.d.clock.now() });
  }

  /** 현장 수령 확인. 교환권이 없거나 위조·남의 교환권이면 404, 이미 수령·취소된 주문이면 409 */
  async pickup(promoterId: string, voucherToken: string, once: IdempotencyRequest): Promise<PartnerPickupResult> {
    const key = this.d.voucherKey;
    if (key === undefined || key === '') throw voucherUnavailable();
    const orderId = voucherOrderIdOf(voucherToken, key);
    if (orderId === undefined) throw orderNotFound();
    return this.d.store.pickup(once, { promoterId, orderId, nowMs: this.d.clock.now() });
  }

  /** 송장 CSV 묶음. 파일 자체를 못 읽으면 422(까닭 detail), 행마다 따로 반영한다 */
  async importShipments(promoterId: string, bytes: Uint8Array, once: IdempotencyRequest): Promise<ShipmentImportResult> {
    const rows = parseShipmentCsv(bytes);
    return this.d.store.importShipments(once, { promoterId, rows, nowMs: this.d.clock.now() });
  }

  /** 송장 CSV를 올리면 어떻게 되는지 미리 본다. 아무것도 바꾸지 않는다 */
  async previewShipments(promoterId: string, bytes: Uint8Array): Promise<ShipmentImportResult> {
    return this.d.store.previewShipments({ promoterId, rows: parseShipmentCsv(bytes) });
  }

  /**
   * 배송 명단 내려받기(파트너 관리자, 재인증). 배송 완료 뒤 3개월이 지난 건은 빼고, 사유·건수·거른 조건을 접속기록에
   * 남긴다. 기록하지 못하면 파일을 주지 않는다.
   * @throws ShopProblem 403 reauth-required · 422 invalid-query(행 상한) · 503 reauth-unavailable
   */
  async deliveryExport(promoterId: string, actor: MerchPartnerActor, token: string | undefined, body: DeliveryExportInput): Promise<ExportFile> {
    if (this.d.reauth === undefined) throw reauthRequired();
    let ok: boolean;
    try {
      ok = await this.d.reauth.verify(token, { accountId: actor.accountId, sessionId: actor.sessionId, promoterId });
    } catch (e) {
      if (e instanceof ReauthUnavailable) throw reauthUnavailable();
      throw e;
    }
    if (!ok) throw reauthRequired();
    const nowMs = this.d.clock.now();
    const range = itemRangeOf({ ...(body.from === undefined ? {} : { from: body.from }), ...(body.to === undefined ? {} : { to: body.to }) });
    const statuses = (body.status === undefined || body.status.length === 0 ? ['READY'] : body.status) as MerchItemStatus[];
    const productId = body.productId?.toLowerCase();
    const file = deliveryExportWriter(body.format, nowMs);
    let count = 0;
    let cursor: string | undefined;
    do {
      const page = await this.d.store.itemPage({
        promoterId,
        fulfillment: 'DELIVERY',
        status: statuses,
        ...(productId === undefined ? {} : { productId }),
        ...range,
        ...(cursor === undefined ? {} : { cursor }),
        limit: EXPORT_PAGE_ROWS,
      });
      const open = page.items.filter((r) => deliveryRetentionOf([r.item], nowMs).kind === 'open');
      count += open.length;
      if (count > MAX_EXPORT_ROWS) throw deliveryExportTooLarge();
      await file.add(
        open.map((r) => ({
          orderNumber: r.orderNumber,
          productName: r.item.productName,
          recipientName: r.recipientName ?? '',
          recipientPhone: r.recipientPhone ?? '',
          address: r.deliveryAddress ?? '',
          itemId: r.item.itemId,
        })),
      );
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    const done = await file.finish();
    await this.d.store.recordExport(
      deliveryExportedEvent(
        { eventKey: uuidv7(this.d.clock), promoterId, accessor: actor, nowMs },
        { reason: body.reason, format: body.format, count, statuses, productId, from: body.from, to: body.to },
      ),
    );
    // 사유와 접속지는 접속기록에만 둔다
    this.#log.info({ kind: 'partner-merch-delivery-export', promoterId, count, format: body.format }, '파트너가 굿즈 배송 명단을 내려받았다');
    return done;
  }
}

/** 목록 한 줄(openapi PartnerMerchOrderItem). 주소는 싣지 않고 받는 분은 가린 값만 싣는다 */
export function itemViewOf(row: PartnerItemRow, nowMs: number) {
  const item = row.item;
  const tracking = trackingPartsOf(item.trackingNo);
  const returnTracking = trackingPartsOf(item.returnTrackingNo);
  return {
    itemId: item.itemId,
    orderId: item.orderId,
    orderNumber: row.orderNumber,
    version: row.version,
    status: item.status,
    fulfillment: item.fulfillment,
    productId: item.productId,
    productName: item.productName,
    ticketLinked: item.ticketLinked,
    optionSummary: optionSummaryOf(item),
    quantity: item.quantity,
    orderedAt: row.orderedAt.toISOString(),
    escrow: row.escrow,
    recipient: recipientOf(row, nowMs),
    trackingCarrier: tracking.carrier,
    trackingNo: tracking.number,
    deliveredAt: item.deliveredAt?.toISOString() ?? null,
    pickedUpAt: item.pickedUpAt?.toISOString() ?? null,
    returnReason: (item.returnReason as string | null | undefined) ?? null,
    returnTrackingCarrier: returnTracking.carrier,
    returnTrackingNo: returnTracking.number,
    returnReceivedAt: item.returnReceivedAt?.toISOString() ?? null,
    returnRejectable: isReturnRejectable(item, row.refunds.some(blocksReturnRejection) || !!item.returnAcceptedAt),
    returnRefund: returnRefundOf(row.refunds),
  };
}

/** If-Match(`"7"` 또는 `7`)에서 판을 꺼낸다. 모양이 틀리면 undefined(412) */
export function versionFromIfMatch(value: string): number | undefined {
  const m = /^\s*"?(\d{1,12})"?\s*$/.exec(value);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n >= 1 ? n : undefined;
}
