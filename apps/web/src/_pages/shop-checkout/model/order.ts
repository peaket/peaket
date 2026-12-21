// 굿즈 주문 본문 만들기(SCR-015, openapi MerchOrderCreate, ADR-0089·0101).
// - 한 주문은 한 판매자·한 수령 방식(현장 수령은 한 수령 시간대)이다. 화면은 장바구니 묶음 하나를 한 번에 보낸다.
// - 금액은 보내지 않는다. 서버가 상품 가격·배송비로 계산한다(openapi createShopOrder).
// - 택배만 배송지와 판매자 제공 동의를 받고, 현장 수령은 수령 시간대만 받는다.
// 이 파일은 순수 함수만 둔다(node --test가 바로 불러 본다).
import type { ShopCartGroup, ShopCartLine } from '../../../entities/product/cart.ts';

/** 이 화면에 보인 배송 정보 제공 동의 문안의 판. 서버의 PEAKET_MERCH_CONSENT_VERSION과 같아야 하고, 다르면 422 consent-version-outdated다 */
export const SHOP_CONSENT_VERSION = '2026-10-30';

export interface ShopDeliveryInput {
  recipientName: string;
  recipientPhone: string;
  postalCode: string;
  address: string;
  addressDetail?: string;
}

export interface ShopOrderItemBody {
  productId: string;
  quantity: number;
  options?: Record<string, string>;
}

export type ShopOrderBody =
  | {
      fulfillment: 'DELIVERY';
      items: ShopOrderItemBody[];
      delivery: { recipientName: string; recipientPhone: string; postalCode: string; address: string; addressDetail?: string };
      consents: { provisionToSeller: boolean; consentVersion: string };
    }
  | { fulfillment: 'PICKUP'; items: ShopOrderItemBody[]; pickupSlotId: string };

export interface ShopOrderBodyInput {
  delivery: ShopDeliveryInput;
  /** 판매자에게 배송 정보를 제공하는 데 동의했는가(택배 묶음) */
  shipConsent: boolean;
  /** 고른 수령 시간대(현장 수령 묶음). 장바구니 줄에 있으면 그것을 쓴다 */
  pickupSlotId?: string;
}

const digits = (s: string): string => s.replace(/[^0-9]/g, '');
const trim = (s: string): string => s.trim();

/** 계약 MerchOrderItemInput. 옵션이 없으면 칸을 넣지 않는다(additionalProperties: false) */
function itemsOf(group: Pick<ShopCartGroup, 'lines'>): ShopOrderItemBody[] {
  return group.lines.map((l: ShopCartLine) => ({
    productId: l.productId,
    quantity: l.quantity,
    ...(l.options && Object.keys(l.options).length > 0 ? { options: { ...l.options } } : {}),
  }));
}

/**
 * 장바구니 묶음 하나 → 주문 본문.
 * 택배는 배송지와 동의(동의하지 않았으면 false 그대로 보내 서버 422를 받는다), 현장 수령은 수령 시간대 id를 보낸다.
 */
export function toShopOrderBody(group: ShopCartGroup, input: ShopOrderBodyInput): ShopOrderBody {
  const items = itemsOf(group);
  if (group.kind === 'ship') {
    const d = input.delivery;
    return {
      fulfillment: 'DELIVERY',
      items,
      delivery: {
        recipientName: trim(d.recipientName),
        recipientPhone: digits(d.recipientPhone),
        postalCode: trim(d.postalCode),
        address: trim(d.address),
        ...(d.addressDetail && trim(d.addressDetail) !== '' ? { addressDetail: trim(d.addressDetail) } : {}),
      },
      consents: { provisionToSeller: input.shipConsent, consentVersion: SHOP_CONSENT_VERSION },
    };
  }
  const pickupSlotId = input.pickupSlotId ?? group.lines[0]?.pickupSlotId ?? '';
  return { fulfillment: 'PICKUP', items, pickupSlotId };
}

export interface DeliveryErrors {
  recipientName?: string;
  recipientPhone?: string;
  postalCode?: string;
  address?: string;
  addressDetail?: string;
}

/** 배송지 입력을 서버 계약 모양(이름 1~50, 연락처 숫자 8~12, 우편번호 5자리, 주소 1~200, 상세 100)으로 먼저 본다 */
export function deliveryErrors(d: ShopDeliveryInput): DeliveryErrors {
  const out: DeliveryErrors = {};
  const name = trim(d.recipientName);
  if (name === '') out.recipientName = '받는 분 이름을 입력해 주세요';
  else if (name.length > 50) out.recipientName = '받는 분 이름은 50자 이하로 입력해 주세요';
  const phone = digits(d.recipientPhone);
  if (phone === '') out.recipientPhone = '연락처를 입력해 주세요';
  else if (phone.length < 8 || phone.length > 12) out.recipientPhone = '연락처 자릿수가 맞지 않습니다. 숫자 8~12자리로 입력해 주세요';
  const postal = trim(d.postalCode);
  if (!/^[0-9]{5}$/.test(postal)) out.postalCode = '우편번호 5자리를 입력해 주세요';
  const address = trim(d.address);
  if (address === '') out.address = '주소를 입력해 주세요';
  else if (address.length > 200) out.address = '주소는 200자 이하로 입력해 주세요';
  if (trim(d.addressDetail ?? '').length > 100) out.addressDetail = '상세 주소는 100자 이하로 입력해 주세요';
  return out;
}

export const hasDeliveryErrors = (e: DeliveryErrors): boolean => Object.keys(e).length > 0;

/** 배송지 입력 오류 가운데 화면에 먼저 알릴 한 줄(필수 입력 순서) */
export function firstDeliveryError(e: DeliveryErrors): string | null {
  return e.recipientName ?? e.recipientPhone ?? e.postalCode ?? e.address ?? e.addressDetail ?? null;
}

/** 주문 생성 응답(본문 또는 Location 머리)에서 주문 ID를 꺼낸다. 둘 다 없으면 undefined */
export function orderIdOf(response: { data?: unknown; location?: string | null }): string | undefined {
  const data = response.data;
  if (typeof data === 'object' && data !== null) {
    const id = (data as { orderId?: unknown }).orderId;
    if (typeof id === 'string' && id !== '') return id;
  }
  const location = response.location;
  if (typeof location === 'string' && location !== '') {
    const path = location.split('?')[0]!.replace(/\/+$/, '');
    const last = path.slice(path.lastIndexOf('/') + 1);
    if (last !== '') {
      try {
        return decodeURIComponent(last);
      } catch {
        return last;
      }
    }
  }
  return undefined;
}

export interface CreatedShopOrder {
  orderId: string;
  fulfillment: 'DELIVERY' | 'PICKUP';
  paymentStore: 'STANDARD' | 'ESCROW';
  stockReservedUntil?: string;
}

/** 주문 생성 201 → 화면 값. 본문 칸이 비면 묶음의 수령 방식으로 보충한다(서버는 택배=에스크로, 현장=일반 상점) */
export function createdShopOrderOf(response: { data?: unknown; location?: string | null }, kind: 'ship' | 'site'): CreatedShopOrder | undefined {
  const orderId = orderIdOf(response);
  if (!orderId) return undefined;
  const data = typeof response.data === 'object' && response.data !== null ? (response.data as { fulfillment?: unknown; paymentStore?: unknown; stockReservedUntil?: unknown }) : {};
  const fulfillment: 'DELIVERY' | 'PICKUP' = data.fulfillment === 'PICKUP' || data.fulfillment === 'DELIVERY' ? data.fulfillment : kind === 'ship' ? 'DELIVERY' : 'PICKUP';
  const paymentStore: 'STANDARD' | 'ESCROW' = data.paymentStore === 'ESCROW' || data.paymentStore === 'STANDARD' ? data.paymentStore : kind === 'ship' ? 'ESCROW' : 'STANDARD';
  return {
    orderId,
    fulfillment,
    paymentStore,
    ...(typeof data.stockReservedUntil === 'string' && data.stockReservedUntil !== '' ? { stockReservedUntil: data.stockReservedUntil } : {}),
  };
}

/** 같은 본문을 다시 보내면 같은 멱등 키(서버는 같은 키의 다른 본문을 422로 막는다) */
export function shopOrderIdempotencyKey(prev: { key: string; fingerprint: string } | null, fingerprint: string, make: () => string): { key: string; fingerprint: string } {
  return prev && prev.fingerprint === fingerprint ? prev : { key: make(), fingerprint };
}

/** 주문 본문의 지문(사용자 입력이 바뀌면 새 멱등 키) */
export function shopOrderFingerprint(body: ShopOrderBody, groupId: string): string {
  return `${groupId}|${JSON.stringify(body)}`;
}
