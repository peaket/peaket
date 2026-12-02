// 문의하기의 '관련 주문' 선택지. 티켓 주문(GET /v1/orders)과 굿즈 주문(GET /v1/shop/orders)을 함께 화면 글로 바꾼다(d5 §5.30, ADR-0396 결정 7).
// 계약은 orderRef로 예매번호(티켓) 또는 주문번호(굿즈)를 받으므로 선택 값은 그 주문번호다(openapi InquiryCreate.orderRef).
import type { OrderSummary, ShopOrderSummary } from '@peaket/api-client/model';
import { dateTimeText, parseTime } from '../../../shared/lib/kst.ts';

export interface InquiryOrderOption {
  value: string;
  label: string;
}

interface SortedOption extends InquiryOrderOption {
  at: number;
}

const labelOf = (parts: readonly (string | undefined)[]): string => parts.filter((v): v is string => v !== undefined && v !== '').join(' · ');

/** 티켓 주문 하나 → 선택지. 예매번호가 없으면 고를 수 없다 */
export function orderOptionOf(order: OrderSummary): InquiryOrderOption | undefined {
  const booking = typeof order.bookingNumber === 'string' ? order.bookingNumber.trim() : '';
  if (booking === '') return undefined;
  const start = parseTime(order.eventStartsAt);
  const tiers = (order.tiers ?? [])
    .filter((t) => (t.quantity ?? 0) > 0)
    .map((t) => `${t.tierName ?? '좌석'} ${t.quantity}매`)
    .join(', ');
  const title = typeof order.eventTitle === 'string' && order.eventTitle.trim() !== '' ? order.eventTitle : '주문';
  return {
    value: booking,
    label: labelOf([title, start === undefined ? undefined : dateTimeText(start), tiers === '' ? undefined : tiers, `예매번호 ${booking}`]),
  };
}

/** 굿즈 주문 하나 → 선택지. 주문번호가 없으면 고를 수 없다 */
export function goodsOrderOptionOf(order: ShopOrderSummary): InquiryOrderOption | undefined {
  const number = typeof order.orderNumber === 'string' ? order.orderNumber.trim() : '';
  if (number === '') return undefined;
  const start = parseTime(order.createdAt);
  const first = order.items?.[0]?.name;
  const extra = (order.items?.length ?? 0) > 1 ? ` 외 ${order.items!.length - 1}건` : '';
  const title = first ? `${first}${extra}` : '굿즈 주문';
  const fulfillment = order.fulfillment === 'PICKUP' ? '현장 수령' : order.fulfillment === 'WALLET' ? '월렛' : '택배';
  return {
    value: number,
    label: labelOf([title, start === undefined ? undefined : dateTimeText(start), fulfillment, `주문번호 ${number}`]),
  };
}

/** 목록 → 선택지(같은 값은 하나만). 두 목록을 주문 시각 내림차순으로 섞는다 */
export function orderOptionsOf(orders: readonly OrderSummary[], goods: readonly ShopOrderSummary[] = []): readonly InquiryOrderOption[] {
  const merged: SortedOption[] = [];
  const at = (iso: string | undefined): number => {
    const ms = iso === undefined ? Number.NaN : Date.parse(iso);
    return Number.isFinite(ms) ? ms : 0;
  };
  for (const order of orders) {
    const option = orderOptionOf(order);
    if (option !== undefined) merged.push({ ...option, at: at(order.createdAt) });
  }
  for (const order of goods) {
    const option = goodsOrderOptionOf(order);
    if (option !== undefined) merged.push({ ...option, at: at(order.createdAt) });
  }
  merged.sort((a, b) => b.at - a.at);
  const seen = new Set<string>();
  const out: InquiryOrderOption[] = [];
  for (const option of merged) {
    if (seen.has(option.value)) continue;
    seen.add(option.value);
    out.push({ value: option.value, label: option.label });
  }
  return out;
}
