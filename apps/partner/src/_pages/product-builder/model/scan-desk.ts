// 송장 스캔 등록의 규칙(SCR-023, ADR-0649). 스캐너는 글자를 치고 Enter를 누르는 키보드로 본다.
// 찍힌 글자가 주문 번호인지 송장 번호인지, 그 주문을 지금 보낼 수 있는지를 여기서 정하고 화면의 상태는 use-scan-desk.ts가 든다.
import type { MerchOrderItem } from '@/shared/api/partner-live';
import { carrierLabel, checkInvoice } from './shipping-live.ts';

/** 주문 번호의 꼴(ADR-0396). 옛 번호는 16진수라 A~F가 든다 */
const ORDER_NUMBER = /^M[0-9A-F]{12}$/;
/** 한글 자판에서 M 자리의 글자. 숫자는 그대로 찍히므로 주문 번호를 되살릴 수 있다 */
const HANGUL_M = /^ㅡ/;
const HANGUL = /[ㄱ-ㆎ가-힣]/;

export type Scan = { kind: 'order'; orderNumber: string } | { kind: 'invoice'; trackingNo: string } | { kind: 'refused'; text: string };

export function readScan(raw: string): Scan {
  const text = raw.trim().replace(HANGUL_M, 'M');
  const orderNumber = text.toUpperCase();
  if (ORDER_NUMBER.test(orderNumber)) return { kind: 'order', orderNumber };
  if (HANGUL.test(text)) return { kind: 'refused', text: '한글이 찍혔습니다. 키보드를 영문으로 바꾼 뒤 다시 찍어 주세요.' };
  const trackingNo = plainTrackingNo(text);
  if (isTrackingNo(trackingNo)) return { kind: 'invoice', trackingNo };
  return { kind: 'refused', text: `주문 번호도 송장 번호도 아닙니다(${text.slice(0, 40)}). 다른 바코드를 찍지 않았는지 확인해 주세요.` };
}

/** 사람이 읽기 좋게 넣은 빈칸과 줄표를 뺀다. 같은 송장이 두 가지로 적히지 않게 한다 */
export const plainTrackingNo = (text: string): string => text.replace(/[\s-]/g, '');

export const isTrackingNo = (text: string): boolean => checkInvoice('CJ', text).errors.trackingNo === undefined && !ORDER_NUMBER.test(text);

export type OrderLookup =
  | { kind: 'ready'; items: readonly MerchOrderItem[] }
  /** 이미 보냈다. 송장을 고칠 수는 있다 */
  | { kind: 'sent'; text: string }
  | { kind: 'refused'; text: string };

/** 찍은 주문을 지금 보낼 수 있는가. items는 그 주문의 항목 모두다 */
export function lookUpOrder(orderNumber: string, items: readonly MerchOrderItem[]): OrderLookup {
  if (items.length === 0) return { kind: 'refused', text: `없는 주문입니다(${orderNumber}). 우리 상품의 주문서인지 확인해 주세요.` };
  const deliveries = items.filter((item) => item.fulfillment === 'DELIVERY');
  if (deliveries.length === 0) return { kind: 'refused', text: `택배로 보내는 주문이 아닙니다(${orderNumber}). 현장에서 받는 주문인지 확인해 주세요.` };
  const waiting = deliveries.filter((item) => item.status === 'READY');
  if (waiting.length > 0) return { kind: 'ready', items: waiting };
  const sent = deliveries.filter(isSent);
  if (sent.length > 0) return { kind: 'sent', text: `이미 송장을 등록한 주문입니다(${orderNumber}, ${trackingsText(sent)}).` };
  return { kind: 'refused', text: `보낼 상품이 없는 주문입니다(${orderNumber}). 취소됐거나 배송이 끝났습니다.` };
}

/** 송장을 고칠 수 있는 항목 */
export const isSent = (item: MerchOrderItem): boolean => item.fulfillment === 'DELIVERY' && item.status === 'SHIPPED';

const trackingOf = (item: MerchOrderItem): string => `${carrierLabel(item.trackingCarrier)} ${item.trackingNo ?? ''}`;

const trackingsText = (items: readonly MerchOrderItem[]): string => [...new Set(items.map(trackingOf))].join(', ');

/** 모두 한 상자로 보냈는가. 아니면 어느 상자를 고칠지 사람이 고른다 */
export const isOneBox = (items: readonly MerchOrderItem[]): boolean => new Set(items.map(trackingOf)).size === 1;
