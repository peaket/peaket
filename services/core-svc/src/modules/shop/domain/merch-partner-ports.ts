// 파트너 배송·반품 처리 포트(SCR-023, FR-024, BAT-610 잔여). 운영은 PostgreSQL(core_app), 단위·HTTP 시험은 메모리 어댑터다.
// 테넌트(promoterId)는 인증 가드가 준 값만 쓰고, 다른 테넌트의 주문·항목은 없는 것과 같은 404로 다룬다.
import type { IdempotencyRef as IdempotencyRequest } from './merch-order.js';
import type { DeliveryExportedEvent, DeliveryViewedEvent } from './merch-delivery-access.js';
import type { DeliveryView, OrderShipmentOutcome, OrderShipmentWrite, PartnerItemFilter, PartnerItemPage, PartnerItemRow, PartnerItemState, PartnerPickupResult, PartnerShipmentOutcome, PartnerStats, PartnerStatsQuery, ShipmentImportResult, ShipmentImportRow, ShipmentWrite } from './merch-partner.js';

export interface MerchPartnerStore {
  /** 주문 항목 한 페이지(커서: 주문 시각 내림차순, 항목 ID) */
  itemPage(q: PartnerItemFilter): Promise<PartnerItemPage>;
  /** 기간·상품·수령 방식별 집계. 개인정보 없음 */
  stats(q: PartnerStatsQuery): Promise<PartnerStats>;
  /**
   * 주문 하나의 배송지. 다른 파트너의 주문은 없는 주문과 같다. 볼 수 있을 때만 접속기록(Outbox)을 같은 트랜잭션에 쓰고,
   * 쓰지 못하면 던진다. 답을 받았으면 기록이 이미 커밋된 것이다.
   */
  viewDelivery(q: { promoterId: string; orderId: string; nowMs: number }, access: DeliveryViewedEvent): Promise<DeliveryView>;
  /** 배송 명단 내려받기의 접속기록(Outbox). 실패하면 던지고, 부르는 쪽은 파일을 주지 않는다 */
  recordExport(access: DeliveryExportedEvent): Promise<void>;
  /**
   * 송장 등록(I3). expectedVersion이 있으면 그 판일 때만 바꾼다(If-Match). 없으면 판을 보지 않는다(CSV 묶음).
   * READY면 SHIPPED로 바꾸고 SHIPPED면 송장만 고친다. 조건이 맞지 않으면 상태를 바꾸지 않는다.
   */
  setShipment(i: ShipmentWrite): Promise<PartnerShipmentOutcome>;
  /**
   * 한 상자의 송장을 한 주문의 항목 여럿에 쓴다(I3, ADR-0649). 모두 쓰거나 아무것도 쓰지 않는다.
   * 이미 모두 같은 송장이면 쓰지 않고 지금 값을 준다. 다른 주문이 쓴 송장은 sharedBox일 때만 받는다.
   */
  setOrderShipment(i: OrderShipmentWrite): Promise<OrderShipmentOutcome>;
  /** 반품 송장. 반품 요청 상태에서만 쓰고, 함께 요청한(한 상자로 오는) 항목에 같은 송장을 적는다. 상태는 그대로다(ADR-0630) */
  setReturnShipment(i: ShipmentWrite): Promise<PartnerShipmentOutcome>;
  /** 반품 도착 확인(I11). 같은 키 다시 오기는 처음 응답을 그대로 돌려준다 */
  receiveArrival(once: IdempotencyRequest, i: { promoterId: string; itemId: string; buyerPaidShipping?: boolean; nowMs: number }): Promise<PartnerItemState>;
  /** 반품 거절(I13). 같은 키 다시 오기는 처음 응답을 그대로 돌려준다 */
  rejectArrival(
    once: IdempotencyRequest,
    i: { promoterId: string; itemId: string; reasonCode: 'DAMAGED_BY_BUYER' | 'VALUE_LOST_BY_USE'; evidence: string; nowMs: number },
  ): Promise<PartnerItemState>;
  /** 교환권이 가리키는 주문의 READY 현장 수령 항목을 모두 PICKED_UP으로. 같은 키 다시 오기는 처음 응답 */
  pickup(once: IdempotencyRequest, i: { promoterId: string; orderId: string; nowMs: number }): Promise<PartnerPickupResult>;
  /** 송장 CSV 묶음. 행마다 따로 반영하고 실패 행만 돌려준다. 같은 키 다시 오기는 처음 응답 */
  importShipments(once: IdempotencyRequest, i: { promoterId: string; rows: readonly ShipmentImportRow[]; nowMs: number }): Promise<ShipmentImportResult>;
  /** 지금 importShipments를 부르면 받을 답. 아무것도 바꾸지 않는다 */
  previewShipments(i: { promoterId: string; rows: readonly ShipmentImportRow[] }): Promise<ShipmentImportResult>;
}

export const MERCH_PARTNER_STORE = Symbol.for('peaket.shop.merch-partner-store');

/**
 * 배송 명단 내려받기 재인증(openapi createPartnerMerchDeliveryExport 403 reauth-required).
 * 정본은 act BOOKER_EXPORT이고, 확인기를 조립하지 않은 환경은 닫힌 대역(늘 false)이다.
 */
export interface MerchPartnerExportReauth {
  /** true면 통과. false는 403 reauth-required, 확인기 장애는 503 reauth-unavailable로 옮긴다 */
  verify(token: string | undefined, o: { accountId: string; sessionId: string; promoterId: string }): Promise<boolean>;
}

export const MERCH_PARTNER_EXPORT_REAUTH = Symbol.for('peaket.shop.merch-partner-export-reauth');

/** 확인기를 꽂지 않은 조립의 닫힌 기본값 */
export const closedMerchPartnerExportReauth: MerchPartnerExportReauth = { verify: async () => false };

/** 교환권 HMAC 열쇠(운영 PEAKET_MERCH_VOUCHER_KEY). 없으면 현장 수령 확인이 503이다 */
export const MERCH_VOUCHER_KEY = Symbol.for('peaket.shop.merch-voucher-key');
