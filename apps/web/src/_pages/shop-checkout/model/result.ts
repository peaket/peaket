// 굿즈 결제 결과의 화면 값(SCR-015 결과, openapi getShopOrder, docs/design/d5 §5.29).
// 주문 번호·상품·수령 안내·교환권을 서버 응답에서 꺼내고, 없는 칸은 안전한 문구로 바꾼다.
// 이 파일은 순수 함수만 둔다(node --test가 바로 불러 본다).
import { dateTimeText, parseTime, timeText } from '../../../shared/lib/kst.ts';

export interface ShopOrderItemLike {
  name: string;
  quantity: number;
  unitPrice?: number;
  options?: Record<string, string>;
  status?: string;
}

export interface ShopOrderDetailLike {
  orderId: string;
  orderNumber?: string;
  fulfillment?: 'DELIVERY' | 'PICKUP' | 'WALLET';
  status?: string;
  totalAmount?: number;
  shippingFee?: number;
  items?: readonly ShopOrderItemLike[];
  delivery?: { recipientName?: string; recipientPhoneMasked?: string; address?: string } | null;
  pickupVoucher?: { code?: string } | null;
  pickupWindow?: { startsAt?: string; endsAt?: string } | null;
  seller?: { legalName?: string } | null;
}

export interface ShopOrderItemView {
  name: string;
  quantity: number;
  unitPrice?: number;
  optionText?: string;
  status?: string;
}

export interface ShopOrderView {
  orderId: string;
  orderNumber: string;
  fulfillment?: 'DELIVERY' | 'PICKUP' | 'WALLET';
  status?: string;
  totalAmount?: number;
  shippingFee?: number;
  items: readonly ShopOrderItemView[];
  /** 택배: 받는 분·가린 연락처·주소 */
  delivery?: { recipientName?: string; recipientPhoneMasked?: string; address?: string };
  /** 현장 수령: '10/25(일) 15:00~16:30' */
  pickupWindowText?: string;
  /** 현장 수령 교환권 코드 */
  pickupVoucherCode?: string;
  sellerName?: string;
}

const optionsText = (o: Record<string, string> | undefined): string | undefined => {
  const entries = Object.entries(o ?? {});
  return entries.length > 0 ? entries.map(([, v]) => v).join(' · ') : undefined;
};

/** 현장 수령 시간대 '10/25(일) 15:00~16:30'. 한쪽만 있으면 있는 쪽만 쓴다 */
export function pickupWindowText(w: ShopOrderDetailLike['pickupWindow']): string | undefined {
  const start = parseTime(w?.startsAt);
  const end = parseTime(w?.endsAt);
  if (start === undefined && end === undefined) return undefined;
  if (start !== undefined && end !== undefined) return `${dateTimeText(start)}~${timeText(end)}`;
  return start !== undefined ? `${dateTimeText(start)}부터` : `${dateTimeText(end!)}까지`;
}

/** 주문 상세 → 결과 화면 값. 주문 번호가 없으면 주문 ID를 보인다 */
export function toShopOrderView(detail: ShopOrderDetailLike): ShopOrderView {
  const items = (detail.items ?? []).map((i): ShopOrderItemView => ({
    name: i.name,
    quantity: i.quantity,
    ...(typeof i.unitPrice === 'number' ? { unitPrice: i.unitPrice } : {}),
    ...(optionsText(i.options) ? { optionText: optionsText(i.options) } : {}),
    ...(i.status ? { status: i.status } : {}),
  }));
  const delivery = detail.delivery ?? undefined;
  const windowText = pickupWindowText(detail.pickupWindow);
  return {
    orderId: detail.orderId,
    orderNumber: detail.orderNumber && detail.orderNumber !== '' ? detail.orderNumber : detail.orderId,
    ...(detail.fulfillment ? { fulfillment: detail.fulfillment } : {}),
    ...(detail.status ? { status: detail.status } : {}),
    ...(typeof detail.totalAmount === 'number' ? { totalAmount: detail.totalAmount } : {}),
    ...(typeof detail.shippingFee === 'number' ? { shippingFee: detail.shippingFee } : {}),
    items,
    ...(delivery ? { delivery } : {}),
    ...(windowText ? { pickupWindowText: windowText } : {}),
    ...(detail.pickupVoucher?.code ? { pickupVoucherCode: detail.pickupVoucher.code } : {}),
    ...(detail.seller?.legalName ? { sellerName: detail.seller.legalName } : {}),
  };
}

/** 결과 화면에 보일 수령 안내 한 줄(현장 수령은 시간대, 택배는 주소) */
export function fulfillmentTextOf(v: ShopOrderView): string | undefined {
  if (v.fulfillment === 'PICKUP') return v.pickupWindowText ? `현장 수령 ${v.pickupWindowText}` : '현장 수령';
  if (v.fulfillment === 'DELIVERY') return v.delivery?.address ? `택배 배송 ${v.delivery.address}` : '택배 배송';
  return undefined;
}
