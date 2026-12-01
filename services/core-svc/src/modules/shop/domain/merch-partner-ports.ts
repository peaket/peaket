// 파트너 배송·반품 처리 포트(SCR-023, FR-024, BAT-610 잔여). 운영은 PostgreSQL(core_app), 단위·HTTP 시험은 메모리 어댑터다.
// 테넌트(promoterId)는 인증 가드가 준 값만 쓰고, 다른 테넌트의 주문·항목은 없는 것과 같은 404로 다룬다.
import type { IdempotencyRef as IdempotencyRequest } from './merch-order.js';
import type { PartnerItemFilter, PartnerItemPage, PartnerItemRow, PartnerItemState, PartnerPickupResult, PartnerShipmentOutcome, PartnerStats, PartnerStatsQuery, ShipmentImportResult, ShipmentImportRow } from './merch-partner.js';

export interface MerchPartnerStore {
  /** 주문 항목 한 페이지(커서: 주문 시각 내림차순, 항목 ID) */
  itemPage(q: PartnerItemFilter): Promise<PartnerItemPage>;
  /** 기간·상품·수령 방식별 집계. 개인정보 없음 */
  stats(q: PartnerStatsQuery): Promise<PartnerStats>;
  /** 배송 명단 내려받기의 원천(필터에 맞는 전부, 페이지 없음) */
  listForExport(q: PartnerItemFilter): Promise<PartnerItemRow[]>;
  /**
   * 송장 등록(I3). expectedVersion이 있으면 그 판일 때만 바꾼다(If-Match). 없으면 판을 보지 않는다(CSV 묶음).
   * READY면 SHIPPED로 바꾸고 SHIPPED면 송장만 고친다. 조건이 맞지 않으면 상태를 바꾸지 않는다.
   */
  setShipment(i: {
    promoterId: string;
    itemId: string;
    carrier: string;
    trackingNo: string;
    expectedVersion?: number | undefined;
    nowMs: number;
  }): Promise<PartnerShipmentOutcome>;
  /** 반품 도착 확인(I11). 같은 키 다시 오기는 처음 응답을 그대로 돌려준다 */
  receiveArrival(once: IdempotencyRequest, i: { promoterId: string; itemId: string; nowMs: number }): Promise<PartnerItemState>;
  /** 반품 거절(I13). 같은 키 다시 오기는 처음 응답을 그대로 돌려준다 */
  rejectArrival(
    once: IdempotencyRequest,
    i: { promoterId: string; itemId: string; reasonCode: 'DAMAGED_BY_BUYER' | 'VALUE_LOST_BY_USE'; evidence: string; nowMs: number },
  ): Promise<PartnerItemState>;
  /** 교환권이 가리키는 주문의 READY 현장 수령 항목을 모두 PICKED_UP으로. 같은 키 다시 오기는 처음 응답 */
  pickup(once: IdempotencyRequest, i: { promoterId: string; orderId: string; nowMs: number }): Promise<PartnerPickupResult>;
  /** 송장 CSV 묶음. 행마다 따로 반영하고 실패 행만 돌려준다. 같은 키 다시 오기는 처음 응답 */
  importShipments(once: IdempotencyRequest, i: { promoterId: string; rows: readonly ShipmentImportRow[]; nowMs: number }): Promise<ShipmentImportResult>;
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
