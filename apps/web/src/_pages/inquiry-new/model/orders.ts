// 문의하기의 '관련 주문' 선택지. GET /v1/orders의 내 주문을 화면 글로 바꾼다(d5 §5.30).
// 계약은 orderRef로 예매번호(또는 주문번호)를 받으므로 선택 값은 bookingNumber다(openapi InquiryCreate.orderRef).
import type { OrderSummary } from '@peaket/api-client/model';
import { dateTimeText, parseTime } from '../../../shared/lib/kst.ts';

export interface InquiryOrderOption {
  value: string;
  label: string;
}

/** 주문 하나 → 선택지. 예매번호가 없으면 고를 수 없다 */
export function orderOptionOf(order: OrderSummary): InquiryOrderOption | undefined {
  const booking = typeof order.bookingNumber === 'string' ? order.bookingNumber.trim() : '';
  if (booking === '') return undefined;
  const start = parseTime(order.eventStartsAt);
  const tiers = (order.tiers ?? [])
    .filter((t) => (t.quantity ?? 0) > 0)
    .map((t) => `${t.tierName ?? '좌석'} ${t.quantity}매`)
    .join(', ');
  const title = typeof order.eventTitle === 'string' && order.eventTitle.trim() !== '' ? order.eventTitle : '주문';
  const label = [title, start === undefined ? undefined : dateTimeText(start), tiers === '' ? undefined : tiers, `예매번호 ${booking}`]
    .filter((v) => v !== undefined && v !== '')
    .join(' · ');
  return { value: booking, label };
}

/** 목록 → 선택지(예매번호가 같은 줄은 하나만) */
export function orderOptionsOf(orders: readonly OrderSummary[]): readonly InquiryOrderOption[] {
  const seen = new Set<string>();
  const out: InquiryOrderOption[] = [];
  for (const order of orders) {
    const option = orderOptionOf(order);
    if (option === undefined || seen.has(option.value)) continue;
    seen.add(option.value);
    out.push(option);
  }
  return out;
}
