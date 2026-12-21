// 굿즈 결제 버튼의 이유 있는 비활성(SCR-015, d2 §3.6·d5 §5.15).
// 장바구니 문제 → 배송지 필수 입력 → 배송 정보 제공 동의 → 수령 시간대 → 결제수단 → 재고 예약 만료 순서로 막는다.
import type { ShopPaymentMethod } from './payment';
export interface ShopPayBlockInput {
  /** 장바구니 묶음의 문제(품절·수량 한도 등) */
  problems: readonly string[];
  /** 택배 묶음의 첫 배송지 입력 오류(없으면 null) */
  deliveryError: string | null;
  /** 판매자에게 배송 정보 제공에 동의했는가 */
  shipConsent: boolean;
  /** 현장 수령 묶음에서 고른 수령 시간대 id(없으면 '') */
  chosenSlot: string;
  /** 고른 결제수단(없으면 null) */
  method?: ShopPaymentMethod | null;
  /** 진행 중 주문의 재고 예약 시간이 지났는가 */
  reservationExpired: boolean;
}

/** 배송 정보 제공 동의 전 결제 버튼의 막힘. 버튼 아래 문구는 띄우지 않고 동의 체크박스로 이유를 잇는다 */
export const SHIP_CONSENT_PAY_REASON = '배송 정보 제공 동의 필요';

export function shopPayBlockReason(kind: 'ship' | 'site', input: ShopPayBlockInput): string | null {
  if (input.problems.length > 0) return input.problems[0] ?? null;
  if (kind === 'ship') {
    if (input.deliveryError) return input.deliveryError;
    if (!input.shipConsent) return SHIP_CONSENT_PAY_REASON;
  }
  if (kind === 'site' && input.chosenSlot === '') return '수령 시간대를 고르면 결제할 수 있습니다';
  if (input.method === null) return '결제수단을 골라 주세요';
  if (input.reservationExpired) return '재고 예약 시간이 지났습니다. 장바구니에서 다시 주문해 주세요';
  return null;
}
