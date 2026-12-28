// SCR-055 굿즈 반품 요청의 화면 규칙(POL-016 §1.4, openapi createShopOrderReturn, ADR-0628). 최종 판정은 서버가 한다.
import { SELLER_PROVISION_CONSENT_VERSION } from '../../../shared/config/seller-consent.ts';
import type { ShopOrderDetail, ShopOrderItem } from '@peaket/api-client/model';

export type ReturnReason = 'CHANGE_OF_MIND' | 'DEFECT_OR_MISMATCH';
type ReturnOrder = Pick<ShopOrderDetail, 'fulfillment' | 'paymentStore' | 'purchaseConfirmedAt' | 'shippingFee' | 'returnPolicy'> & { items?: readonly ShopOrderItem[] };

export interface ReturnOption {
  itemId: string;
  label: string;
  amount: number;
  /** 단순 변심으로도 반품할 수 있는가. 상품 이상·설명과 다름은 늘 된다 */
  allowsChangeOfMind: boolean;
}

export interface ReturnForm {
  options: ReturnOption[];
  /** 구매 확정 전의 결제대금예치 주문은 전체만 반품한다(ADR-0062) */
  wholeOnly: boolean;
  fee: number;
  /** 주문 전체를 반품할 때 함께 돌려받는 처음 배송비 */
  shippingFee: number;
  isDelivery: boolean;
  /** 현장에서 받은 상품이라 택배가 가지러 갈 주소를 받는다(ADR-0630) */
  needsPickup: boolean;
  orderItemCount: number;
}

/** 결제대금예치 상점의 주문은 구매를 확정하기 전에는 전체만 취소·반품한다(ADR-0062). 서버와 같은 조건이다 */
export const isWholeOnly = (d: Pick<ShopOrderDetail, 'paymentStore' | 'purchaseConfirmedAt'>): boolean => d.paymentStore === 'ESCROW' && !d.purchaseConfirmedAt;

const isPast = (iso: string | null | undefined, nowMs: number): boolean => typeof iso === 'string' && Date.parse(iso) < nowMs;

/** 지금 반품할 것이 없으면 null */
export function returnFormOf(d: ReturnOrder, nowMs: number): ReturnForm | null {
  const items = d.items ?? [];
  const returnable = items.filter((i) => i.returnable === true);
  const wholeOnly = isWholeOnly(d);
  if (returnable.length === 0 || (wholeOnly && returnable.length < items.length)) return null;
  const isDelivery = d.fulfillment === 'DELIVERY';
  return {
    options: returnable.map((i) => ({
      itemId: i.itemId ?? '',
      label: `${i.name} · ${i.quantity}개`,
      amount: (i.unitPrice ?? 0) * i.quantity,
      // 입장이 시작된 부가 상품(취소할 수 없음)은 상품 이상만 받는다
      allowsChangeOfMind: d.fulfillment === 'WALLET' ? i.cancellable === true : !isPast(i.returnDueAt, nowMs),
    })),
    wholeOnly,
    fee: d.fulfillment !== 'WALLET' ? (d.returnPolicy?.returnShippingFee ?? 0) : 0,
    shippingFee: d.shippingFee ?? 0,
    isDelivery,
    needsPickup: d.fulfillment === 'PICKUP',
    orderItemCount: items.length,
  };
}

/** 고른 항목을 단순 변심으로 반품할 수 있는가 */
export const allowsChangeOfMind = (f: ReturnForm, picked: ReadonlySet<string>): boolean => f.options.filter((o) => picked.has(o.itemId)).every((o) => o.allowsChangeOfMind);

/** 환급 예상. 실제 금액은 서버가 반품을 끝낼 때 정한다 */
export function returnQuote(f: ReturnForm, picked: ReadonlySet<string>, reason: ReturnReason): { fee: number; refund: number } {
  const goods = f.options.filter((o) => picked.has(o.itemId)).reduce((sum, o) => sum + o.amount, 0);
  const isWholeOrder = picked.size === f.orderItemCount;
  const paid = goods + (isWholeOrder ? f.shippingFee : 0);
  const fee = reason === 'CHANGE_OF_MIND' ? Math.min(f.fee, Math.max(0, paid - 1)) : 0;
  return { fee, refund: paid - fee };
}

/** 돌려보내는 방법. 반품 택배는 판매자가 부르고 비용도 낸다(ADR-0539 결정 2) */
export const sendBackText = (f: ReturnForm): string =>
  f.isDelivery || f.needsPickup ? '판매자가 택배를 보내 상품을 거둡니다. 택배비를 따로 내지 마세요' : '돌려주는 방법은 고객센터에서 안내합니다';

export interface PickupInput {
  recipientName: string;
  postalCode: string;
  address: string;
  addressDetail: string;
}

export const EMPTY_PICKUP: PickupInput = { recipientName: '', postalCode: '', address: '', addressDetail: '' };

/** 수거지에서 먼저 고칠 것 한 줄. 없으면 null(계약 MerchDelivery의 꼴) */
export function pickupError(p: PickupInput, isAgreed: boolean): string | null {
  const name = p.recipientName.trim();
  if (name === '' || name.length > 50) return '택배 기사가 찾을 분의 이름을 50자 이하로 입력해 주세요';
  if (!/^[0-9]{5}$/.test(p.postalCode.trim()) || p.address.trim() === '' || p.address.trim().length > 200) return '상품을 가지러 갈 주소를 입력해 주세요';
  if (p.addressDetail.trim().length > 100) return '상세 주소는 100자 이하로 입력해 주세요';
  return isAgreed ? null : '판매자에게 수거 정보를 제공하는 데 동의해야 반품을 요청할 수 있습니다';
}

export function pickupBody(p: PickupInput): { pickup: { recipientName: string; postalCode: string; address: string; addressDetail?: string }; consents: { provisionToSeller: true; consentVersion: string } } {
  const detail = p.addressDetail.trim();
  return {
    pickup: { recipientName: p.recipientName.trim(), postalCode: p.postalCode.trim(), address: p.address.trim(), ...(detail ? { addressDetail: detail } : {}) },
    consents: { provisionToSeller: true, consentVersion: SELLER_PROVISION_CONSENT_VERSION },
  };
}

export function returnErrorText(e: unknown): string {
  const p = e as { status?: unknown; type?: unknown } | null;
  const type = typeof p?.type === 'string' ? (p.type.split('/').pop() ?? '') : '';
  if (type === 'escrow-partial-not-allowed') return '구매를 확정하기 전에는 주문 전체만 반품할 수 있습니다';
  if (type === 'merch-return-not-allowed') return '반품할 수 없는 상품이 있거나 기한이 지났습니다. 화면을 새로 고쳐 확인해 주세요';
  if (type === 'contact-required') return '계정 설정에서 휴대폰 번호를 등록한 뒤 요청해 주세요. 택배 기사가 그 번호로 연락합니다';
  if (type === 'consent-version-outdated') return '동의 문안이 바뀌었습니다. 화면을 새로 고친 뒤 다시 요청해 주세요';
  if (p?.status === 400) return '입력한 내용을 다시 확인해 주세요';
  if (p?.status === 401) return '로그인이 끝났습니다. 다시 로그인한 뒤 요청해 주세요';
  return '반품 요청이 접수됐는지 확인하지 못했습니다. 다시 눌러도 한 번만 접수됩니다';
}

/** 서버가 받지 않기로 정한 답이다. 다음 요청은 새 요청이므로 멱등 키를 새로 만든다 */
export const isReturnRefused = (e: unknown): boolean => {
  const status = (e as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;
};
