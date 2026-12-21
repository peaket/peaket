// 굿즈 주문·결제의 실패 → 화면 문구(SCR-015, openapi createShopOrder·createShopOrderPayment·createShopOrderPaymentAcceptance·getShopOrderPaymentStatus).
// 서버의 title·detail은 쓰지 않고 응답 상태와 problem type만으로 화면 문구를 고른다(guidelines §12, docs/frontend.md §4.1).
// 이 파일은 순수 함수만 둔다(node --test가 바로 불러 본다).
import type { ShopPaymentMethod } from './payment';

export interface ShopProblemLike {
  status?: number;
  type?: string;
}

export type ShopOrderOutcome =
  | { kind: 'login' }
  | { kind: 'not-found' }
  | { kind: 'unknown' }
  | { kind: 'sold-out' }
  | { kind: 'in-progress' }
  | { kind: 'mixed' }
  | { kind: 'quantity-limit' }
  | { kind: 'options' }
  | { kind: 'product-unavailable' }
  | { kind: 'pickup-slot' }
  | { kind: 'consent' }
  | { kind: 'consent-outdated' }
  /** 계정에 등록한 휴대폰 번호가 없다(422 contact-required, ADR-0503) */
  | { kind: 'contact' }
  /** 계정 번호를 확인하지 못했다(503 contact-unavailable, ADR-0503) */
  | { kind: 'contact-unavailable' }
  | { kind: 'input' }
  | { kind: 'unavailable' }
  | { kind: 'busy' }
  | { kind: 'retry' };

/** 주문 생성 실패 → 화면(openapi createShopOrder 응답표) */
export function shopOrderOutcome(e: ShopProblemLike): ShopOrderOutcome {
  switch (e.status) {
    case 400:
    case 415:
      return { kind: 'input' };
    case 401:
      return { kind: 'login' };
    case 404:
      return { kind: 'not-found' };
    case 409:
      if (e.type === 'merch-sold-out') return { kind: 'sold-out' };
      if (e.type === 'merch-order-in-progress') return { kind: 'in-progress' };
      // 탈퇴를 미루는 중인 계정 등, 화면이 할 수 있는 일이 없는 409
      return { kind: 'unknown' };
    case 422:
      switch (e.type) {
        case 'merch-order-mixed':
          return { kind: 'mixed' };
        case 'consent-required':
          return { kind: 'consent' };
        case 'consent-version-outdated':
          return { kind: 'consent-outdated' };
        case 'contact-required':
          return { kind: 'contact' };
        case 'merch-quantity-limit-exceeded':
          return { kind: 'quantity-limit' };
        case 'merch-options-invalid':
          return { kind: 'options' };
        case 'merch-product-unavailable':
          return { kind: 'product-unavailable' };
        case 'pickup-slot-unavailable':
          return { kind: 'pickup-slot' };
        default:
          return { kind: 'input' };
      }
    case 429:
      return { kind: 'busy' };
    case 503:
      return e.type === 'contact-unavailable' ? { kind: 'contact-unavailable' } : { kind: 'unavailable' };
    default:
      return { kind: 'retry' };
  }
}

/** 주문 실패 문구. 택배 503은 결제 상점(에스크로) 준비 중이라는 뜻이라 따로 안내한다(ADR-0299 결정 3) */
export function shopOrderProblemText(out: ShopOrderOutcome, fulfillment: 'DELIVERY' | 'PICKUP'): string {
  switch (out.kind) {
    case 'login':
      return '로그인이 필요합니다. 로그인한 뒤 다시 주문해 주세요';
    case 'not-found':
      return '주문 정보를 찾지 못했습니다. 장바구니로 돌아가 다시 시도해 주세요';
    case 'sold-out':
      return '방금 품절되었습니다. 장바구니에서 빼고 다시 주문해 주세요';
    case 'in-progress':
      return '앞선 주문을 만들고 있습니다. 잠시 뒤 다시 시도해 주세요';
    case 'mixed':
      return '한 주문에는 같은 판매자·같은 수령 방식의 상품만 담을 수 있습니다';
    case 'quantity-limit':
      return '계정당 살 수 있는 수량을 넘었습니다. 수량을 줄여 주세요';
    case 'options':
      return '상품 옵션을 다시 골라 주세요';
    case 'product-unavailable':
      return '판매가 끝났거나 지금 살 수 없는 상품이 있습니다. 장바구니에서 확인해 주세요';
    case 'pickup-slot':
      return '고른 수령 시간대를 쓸 수 없습니다. 다른 시간대를 골라 주세요';
    case 'consent':
      return '판매자에게 배송 정보를 제공하는 데 동의해야 주문할 수 있습니다';
    case 'consent-outdated':
      return '동의 문안이 바뀌었습니다. 내용을 다시 확인하고 동의해 주세요';
    case 'contact':
      return '계정에 등록한 휴대폰 번호가 없습니다. 휴대폰 인증으로 연락처를 등록해 주세요';
    case 'contact-unavailable':
      return '연락처를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
    case 'input':
      return '입력한 내용을 확인해 주세요';
    case 'unavailable':
      return fulfillment === 'DELIVERY'
        ? '택배 주문의 결제를 준비하고 있습니다. 잠시 뒤 다시 시도해 주세요'
        : '지금은 주문을 받지 못합니다. 잠시 뒤 다시 시도해 주세요';
    case 'busy':
      return '요청이 많습니다. 잠시 뒤 다시 시도해 주세요';
    case 'unknown':
      return '지금 주문할 수 없습니다. 장바구니로 돌아가 확인해 주세요';
    default:
      return '주문을 만들지 못했습니다. 다시 시도해 주세요';
  }
}

export type ShopPaymentStartOutcome =
  | { kind: 'login' }
  | { kind: 'not-found' }
  | { kind: 'expired' }
  | { kind: 'already-accepted' }
  | { kind: 'attempts-exceeded' }
  | { kind: 'paused'; retryAfterSeconds?: number }
  | { kind: 'unavailable' }
  | { kind: 'input' }
  | { kind: 'busy' }
  | { kind: 'retry' };

/** 결제 시도 시작 실패 → 화면(openapi createShopOrderPayment 응답표) */
export function shopPaymentStartOutcome(e: ShopProblemLike & { retryAfterSeconds?: number }): ShopPaymentStartOutcome {
  switch (e.status) {
    case 400:
    case 415:
      return { kind: 'input' };
    case 401:
      return { kind: 'login' };
    case 404:
      return { kind: 'not-found' };
    case 409:
      if (e.type === 'payment-already-accepted') return { kind: 'already-accepted' };
      if (e.type === 'payment-attempts-exceeded') return { kind: 'attempts-exceeded' };
      if (e.type === 'order-expired') return { kind: 'expired' };
      return { kind: 'retry' };
    case 429:
      return { kind: 'busy' };
    case 503:
      return e.type === 'new-payment-paused'
        ? { kind: 'paused', ...(e.retryAfterSeconds !== undefined ? { retryAfterSeconds: e.retryAfterSeconds } : {}) }
        : { kind: 'unavailable' };
    default:
      return { kind: 'retry' };
  }
}

export function shopPaymentStartText(out: ShopPaymentStartOutcome, fulfillment: 'DELIVERY' | 'PICKUP'): string {
  switch (out.kind) {
    case 'login':
      return '로그인이 필요합니다. 로그인한 뒤 다시 결제해 주세요';
    case 'not-found':
      return '주문을 찾지 못했습니다. 장바구니로 돌아가 다시 주문해 주세요';
    case 'expired':
      return '재고 예약 시간이 지나 주문이 끝났습니다. 장바구니에서 다시 주문해 주세요';
    case 'already-accepted':
      return '다른 탭에서 이미 결제를 접수했습니다. 결제 결과를 확인해 주세요';
    case 'attempts-exceeded':
      return '결제를 여러 번 시도해 더 이상 새로 시작할 수 없습니다. 주문 내역에서 상태를 확인해 주세요';
    case 'paused':
      return '새 결제가 잠시 멈췄습니다. 잠시 뒤 다시 시도해 주세요';
    case 'unavailable':
      return fulfillment === 'DELIVERY' ? '택배 주문의 결제를 준비하고 있습니다. 잠시 뒤 다시 시도해 주세요' : '결제사를 지금 쓸 수 없습니다. 잠시 뒤 다시 시도해 주세요';
    case 'input':
      return '결제수단을 다시 골라 주세요';
    case 'busy':
      return '요청이 많습니다. 잠시 뒤 다시 시도해 주세요';
    default:
      return '결제를 시작하지 못했습니다. 다시 시도해 주세요';
  }
}

export type ShopAcceptOutcome =
  | { kind: 'login' }
  | { kind: 'already-accepted' }
  | { kind: 'expired' }
  | { kind: 'sold-out' }
  | { kind: 'mismatch' }
  | { kind: 'not-found' }
  | { kind: 'unavailable' }
  | { kind: 'input' }
  | { kind: 'busy' }
  | { kind: 'retry' };

/** 결제 접수 실패 → 화면(openapi createShopOrderPaymentAcceptance 응답표) */
export function shopAcceptOutcome(e: ShopProblemLike): ShopAcceptOutcome {
  switch (e.status) {
    case 400:
    case 415:
      return { kind: 'input' };
    case 401:
      return { kind: 'login' };
    case 404:
      return { kind: 'not-found' };
    case 409:
      if (e.type === 'payment-already-accepted') return { kind: 'already-accepted' };
      if (e.type === 'order-expired') return { kind: 'expired' };
      if (e.type === 'merch-sold-out') return { kind: 'sold-out' };
      if (e.type === 'payment-attempt-mismatch') return { kind: 'mismatch' };
      return { kind: 'retry' };
    case 429:
      return { kind: 'busy' };
    case 503:
      return { kind: 'unavailable' };
    default:
      return { kind: 'retry' };
  }
}

export function shopAcceptText(out: ShopAcceptOutcome): string {
  switch (out.kind) {
    case 'login':
      return '로그인이 필요합니다. 로그인한 뒤 결제 결과를 확인해 주세요';
    case 'already-accepted':
      return '이미 결제를 접수했습니다. 결제 결과를 확인합니다';
    case 'expired':
      return '재고 예약 시간이 지나 주문이 끝났습니다. 요금은 청구되지 않았습니다';
    case 'sold-out':
      return '결제하는 사이 품절되었습니다. 요금은 청구되지 않았습니다';
    case 'mismatch':
      return '결제 시도가 바뀌었습니다. 장바구니에서 다시 결제해 주세요';
    case 'not-found':
      return '주문을 찾지 못했습니다. 주문 내역에서 상태를 확인해 주세요';
    case 'unavailable':
      return '결제 결과를 접수하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
    case 'input':
      return '결제 결과 값이 맞지 않습니다. 장바구니에서 다시 결제해 주세요';
    case 'busy':
      return '요청이 많습니다. 잠시 뒤 다시 시도해 주세요';
    default:
      return '결제 결과를 접수하지 못했습니다. 다시 시도해 주세요';
  }
}

/** 결제 상태 FAILED의 실패 범주 → 문구(payment §4 분석용 실패 범주) */
const PAYMENT_FAILURE: Record<string, string> = {
  CARD_DECLINED: '카드사가 결제를 승인하지 않았습니다. 요금은 청구되지 않았습니다',
  USER_ABORTED: '결제창에서 결제를 취소했습니다. 요금은 청구되지 않았습니다',
  VALIDATION: '결제 정보가 맞지 않아 승인되지 않았습니다. 요금은 청구되지 않았습니다',
  EXPIRED: '결제 승인 시간이 지나 승인되지 않았습니다. 요금은 청구되지 않았습니다',
  PG_ERROR: '결제사 오류로 결제하지 못했습니다. 요금은 청구되지 않았습니다',
  THROTTLED: '결제 요청이 많아 처리하지 못했습니다. 요금은 청구되지 않았습니다',
  DEPOSIT_CANCELED: '입금 전에 취소되어 결제가 끝났습니다. 요금은 청구되지 않았습니다',
};

export function shopPaymentFailureText(reason: string | undefined): string {
  return (reason ? PAYMENT_FAILURE[reason] : undefined) ?? '결제를 처리하지 못했습니다. 요금은 청구되지 않았습니다';
}

/** 포트원 결제수단 이름(화면) */
export const SHOP_METHOD_LABEL: Record<ShopPaymentMethod, string> = {
  CARD: '신용·체크카드',
  EASY_PAY: '간편결제',
  TRANSFER: '계좌이체',
  VIRTUAL_ACCOUNT: '가상계좌',
  MOBILE: '휴대폰',
};
