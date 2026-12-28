// SCR-055 굿즈 주문 취소의 화면 규칙(POL-016 §1.4, d5 §5.29, openapi createShopOrderCancellation). 최종 판정은 서버가 한다.
import type { ShopOrderDetail, ShopOrderItem } from '@peaket/api-client/model';
import { isWholeOnly } from './return-request.ts';

type CancelOrder = Pick<ShopOrderDetail, 'status' | 'fulfillment' | 'paymentStore' | 'purchaseConfirmedAt' | 'shippingFee' | 'totalAmount'> & { items?: readonly ShopOrderItem[] };

export interface CancelForm {
  itemIds: string[];
  /** 취소할 상품. 이름 · 수량 */
  lines: string[];
  refund: number;
  /** '발송 전이라' 따위 */
  reason: string;
  /** 이미 보낸 상품이 있어 처음 배송비는 돌려받지 않는다 */
  keepsShippingFee: boolean;
}

const REASON: Record<ShopOrderDetail['fulfillment'], string> = { DELIVERY: '발송 전이라', PICKUP: '수령 전이라', WALLET: '입장 시작 전이라' };
const isClosed = (i: ShopOrderItem): boolean => i.status === 'CANCELLED' || i.status === 'REFUNDED';

/** 지금 취소할 것이 없으면 null. 취소할 수 있는 상품을 모두 취소한다 */
export function cancelFormOf(d: CancelOrder): CancelForm | null {
  if (d.status !== 'PAID') return null;
  const items = d.items ?? [];
  const open = items.filter((i) => !isClosed(i));
  const picked = open.filter((i) => i.cancellable === true);
  const isWhole = picked.length === open.length;
  // 구매 확정 전의 결제대금예치 주문은 전체만 취소한다(ADR-0062)
  if (picked.length === 0 || (!isWhole && isWholeOnly(d))) return null;
  const goods = picked.reduce((sum, i) => sum + (i.unitPrice ?? 0) * i.quantity, 0);
  const shippingFee = d.shippingFee ?? 0;
  const wholeRefund = open.length === items.length ? d.totalAmount : goods + shippingFee;
  return {
    itemIds: picked.map((i) => i.itemId ?? ''),
    lines: picked.map((i) => `${i.name} · ${i.quantity}개`),
    refund: isWhole ? wholeRefund : goods,
    reason: REASON[d.fulfillment],
    keepsShippingFee: !isWhole && shippingFee > 0,
  };
}

const problemOf = (e: unknown): { status: number; type: string } => {
  const p = e as { status?: unknown; type?: unknown } | null;
  return { status: typeof p?.status === 'number' ? p.status : 0, type: typeof p?.type === 'string' ? (p.type.split('/').pop() ?? '') : '' };
};

/** 가상계좌로 낸 주문이라 환급받을 계좌를 먼저 받아야 한다. 결제사가 계좌를 거절한 답도 같다 */
export const needsRefundAccount = (e: unknown): boolean => problemOf(e).status === 422 && problemOf(e).type === 'refund-account-required';

/** 다시 로그인한 확인이 끝났거나 쓰인 뒤다 */
export const needsReauth = (e: unknown): boolean => problemOf(e).type === 'reauth-required';

/** 서버가 주문을 그 사이 바뀐 것으로 본다. 주문을 다시 읽는다 */
export const isOrderChanged = (e: unknown): boolean => problemOf(e).status === 409;

export function cancelErrorText(e: unknown): string {
  const { status, type } = problemOf(e);
  if (type === 'entry-started') return '입장이 시작되어 취소할 수 없습니다';
  if (type === 'escrow-partial-not-allowed') return '구매를 확정하기 전에는 주문 전체만 취소할 수 있습니다';
  if (status === 409) return '그 사이 상품을 보냈거나 이미 취소한 주문입니다. 바뀐 상태를 확인해 주세요';
  if (type === 'reauth-required') return '다시 로그인한 확인이 끝났습니다. 다시 로그인한 뒤 계좌를 입력해 주세요';
  if (needsRefundAccount(e)) return '결제사가 이 계좌를 받지 않았습니다. 계좌를 확인한 뒤 다시 입력해 주세요';
  if (status === 400) return '입력한 내용을 다시 확인해 주세요';
  if (status === 401) return '로그인이 끝났습니다. 다시 로그인한 뒤 취소해 주세요';
  return '취소가 접수됐는지 확인하지 못했습니다. 다시 눌러도 한 번만 취소됩니다';
}
