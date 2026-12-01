// SCR-055 주문 상세의 실제 API 연결 값(F-07-2 남은 몫, openapi GET /v1/orders/{orderId}·GET /v1/shop/orders/{orderId}, d5 §5.29).
// 순수 함수만 둔다. 실행부(api-client·shared/api)는 부르는 쪽(LiveOrderDetail)이 필요할 때 가져온다.
// 티켓 주문은 purchase-svc, 굿즈·부가 상품 주문은 core-svc가 맡아 ID 하나로 두 경로를 모두 시도한다(목록과 같은 규칙).
import type { OrderDetail, ShopOrderDetail, ShopOrderItem } from '@peaket/api-client/model';
import type { HistoryBadge, HistoryTone } from '@/entities/account';
import { dateTimeText, parseTime } from '../../../shared/lib/kst.ts';

/** 상세 경로의 갈래. 목업 주문 ID가 있으면 지금 보드(미리보기)를, 없으면 실제 API를 쓴다. */
export type OrderDetailMode = 'preview' | 'live';

export function orderDetailModeOf(hasMockEntry: boolean): OrderDetailMode {
  return hasMockEntry ? 'preview' : 'live';
}

/** 한 API의 결과. Promise.allSettled 결과를 화면이 읽는 모양으로 줄인다(모델 시험용). */
export type OrderApiResult<T> = { ok: true; data: T } | { ok: false; status: number; traceId?: string };

export type OrderDetailLoad =
  | { kind: 'ticket'; detail: OrderDetail }
  | { kind: 'goods'; detail: ShopOrderDetail }
  | { kind: 'notfound' }
  | { kind: 'forbidden' }
  | { kind: 'login' }
  | { kind: 'error'; traceId?: string };

/**
 * 두 상세 경로의 결과를 하나로 모은다. 차례:
 * ① 하나라도 200이면 그 주문(티켓 먼저) ② 둘 다 404면 없는 주문(계약상 남의 주문도 같은 404)
 * ③ 401이면 로그인 ④ 403이면 권한 없음(계약 밖이지만 게이트웨이가 낼 수 있다) ⑤ 그 밖(5xx·연결 실패)은 오류 화면이다.
 * 서버 title·detail은 쓰지 않고 traceId만 싣는다.
 */
export function resolveOrderDetail(ticket: OrderApiResult<OrderDetail>, goods: OrderApiResult<ShopOrderDetail>): OrderDetailLoad {
  if (ticket.ok) return { kind: 'ticket', detail: ticket.data };
  if (goods.ok) return { kind: 'goods', detail: goods.data };
  const statuses = [ticket.status, goods.status];
  if (statuses.includes(401)) return { kind: 'login' };
  if (statuses.every((s) => s === 404)) return { kind: 'notfound' };
  if (statuses.includes(403)) return { kind: 'forbidden' };
  const traceId = [ticket, goods].find((r): r is Extract<OrderApiResult<unknown>, { ok: false }> => !r.ok && Boolean(r.traceId))?.traceId;
  return traceId ? { kind: 'error', traceId } : { kind: 'error' };
}

/* ---------- 표시 값 ---------- */

const TICKET_STATUS: Record<string, { label: string; tone: HistoryTone }> = {
  CREATED: { label: '결제 확인 중', tone: 'neutral' },
  AUTHENTICATED: { label: '결제 확인 중', tone: 'neutral' },
  ACCEPTED: { label: '결제 확인 중', tone: 'neutral' },
  RESERVED: { label: '결제 확인 중', tone: 'neutral' },
  AWAITING_DEPOSIT: { label: '입금 대기', tone: 'warning' },
  APPROVED: { label: '결제 완료', tone: 'success' },
  UNKNOWN: { label: '결제 결과 확인 중', tone: 'warning' },
  CONFIRMED: { label: '결제 완료', tone: 'success' },
  FAILED: { label: '주문 취소됨', tone: 'outline' },
  COMPENSATED: { label: '보상 완료', tone: 'success' },
  PARTIALLY_REFUNDED: { label: '부분 환불', tone: 'warning' },
  REFUNDED: { label: '환불 완료', tone: 'neutral' },
  EXPIRED: { label: '주문 취소됨', tone: 'outline' },
};

const GOODS_STATUS: Record<string, { label: string; tone: HistoryTone }> = {
  CREATED: { label: '결제 확인 중', tone: 'neutral' },
  AWAITING_DEPOSIT: { label: '입금 대기', tone: 'warning' },
  PAID: { label: '결제 완료', tone: 'success' },
  EXPIRED: { label: '주문 취소됨', tone: 'outline' },
  FAILED: { label: '결제 취소', tone: 'outline' },
};

/** 예매 주문의 배지. 목록(SCR-055)과 같은 글자를 쓰고 발권 지연만 상세에서도 같은 뜻으로 보인다(ADR-0106). */
export function ticketBadgesOf(d: Pick<OrderDetail, 'status' | 'issueDelayed' | 'refundPending' | 'failureReason'>): HistoryBadge[] {
  const base = TICKET_STATUS[d.status] ?? { label: '결제 확인 중', tone: 'neutral' as HistoryTone };
  const badges: HistoryBadge[] = [{ text: d.issueDelayed && d.status === 'APPROVED' ? '결제 완료 · 티켓 발급 중' : base.label, tone: base.tone }];
  if (d.refundPending) badges.push({ text: '환급 보류', tone: 'warning' });
  if (d.status === 'FAILED' && d.failureReason) badges.push({ text: '입금 오류', tone: 'warning' });
  return badges;
}

/** 굿즈 주문의 배지(결제대금예치 포함). 항목별 배지는 상세의 항목 줄이 맡는다. */
export function goodsBadgesOf(d: Pick<ShopOrderDetail, 'status' | 'escrow'>): HistoryBadge[] {
  const base = GOODS_STATUS[d.status] ?? { label: '결제 확인 중', tone: 'neutral' as HistoryTone };
  const badges: HistoryBadge[] = [{ text: base.label, tone: base.tone }];
  if (d.escrow) badges.push({ text: '결제대금예치', tone: 'neutral' });
  return badges;
}

/** 좌석이 확정된 주문은 '예매 확인서', 티켓이 아직 없는 주문은 '주문 상세'다(d5 §5.29). */
export function ticketTitleOf(d: Pick<OrderDetail, 'status' | 'seats'>): '예매 확인서' | '주문 상세' {
  const hasTicket = d.status === 'CONFIRMED' || (d.seats ?? []).some((s) => Boolean(s.ticketId));
  return hasTicket ? '예매 확인서' : '주문 상세';
}

export const GOODS_TITLE = '주문 확인서';

const inKst = (iso: string | null | undefined): string => {
  const ms = parseTime(iso);
  return ms === undefined ? '' : dateTimeText(ms);
};

/** 결제 수단. 카드 끝 4자리만 보이고 전체 번호는 계약에도 없다(d5 §5.29). */
export function paymentText(p: OrderDetail['payment']): string {
  if (!p) return '결제 전';
  const method = p.method?.trim() || '결제 수단 확인 중';
  return p.cardLast4 ? `${method}(끝 ${p.cardLast4})` : method;
}

export function tiersText(tiers: OrderDetail['tiers']): string {
  return (tiers ?? [])
    .filter((t) => t.tierName || t.quantity)
    .map((t) => `${t.tierName ?? '좌석'} ${t.quantity ?? 0}매`)
    .join(' · ');
}

export function seatsText(seats: OrderDetail['seats']): string {
  return (seats ?? []).map((s) => s.seatLabel).filter((v): v is string => Boolean(v)).join(' · ');
}

export function quantityOf(d: Pick<OrderDetail, 'tiers' | 'seats'>): number {
  const fromTiers = (d.tiers ?? []).reduce((n, t) => n + (t.quantity ?? 0), 0);
  return fromTiers > 0 ? fromTiers : (d.seats ?? []).length;
}

export function virtualAccountOf(d: Pick<OrderDetail, 'virtualAccount'>): { bank: string; dueText: string } | null {
  const v = d.virtualAccount;
  if (!v?.bank && !v?.dueAt) return null;
  return { bank: v.bank ?? '은행', dueText: inKst(v.dueAt) || '기한 확인 중' };
}

const CANCEL_STATUS: Record<string, string> = {
  REQUESTED: '취소 접수',
  REFUND_PENDING: '환급 진행 중',
  REFUNDED: '환급 완료',
  VOIDED: '취소 무효',
};

export interface CancellationView {
  id: string;
  target: string;
  requestedText: string;
  deduction: number;
  refund: number;
  dueText: string;
  statusText: string;
  accountRequired: boolean;
}

/** 취소·환급 이력(티켓). 접수일·공제·환급액·환급 예정·상태를 그대로 옮긴다. */
export function cancellationsOf(d: Pick<OrderDetail, 'cancellations'>): CancellationView[] {
  return (d.cancellations ?? []).map((c, i) => ({
    id: c.cancellationId ?? `cancellation-${i}`,
    target: c.ticketId ? `티켓 ${c.ticketId.slice(0, 8)}` : '주문',
    requestedText: inKst(c.requestedAt) || '—',
    deduction: c.deductionAmount ?? 0,
    refund: c.refundAmount ?? 0,
    dueText: inKst(c.refundDueAt) || '—',
    statusText: CANCEL_STATUS[c.status ?? ''] ?? '처리 중',
    accountRequired: c.refundAccountRequired === true,
  }));
}

/* ---------- 굿즈 항목 ---------- */

const ITEM_STATUS: Record<string, HistoryBadge> = {
  READY: { text: '배송 준비', tone: 'neutral' },
  SHIPPED: { text: '배송 중', tone: 'primary' },
  DELIVERED: { text: '배송 완료', tone: 'success' },
  PICKED_UP: { text: '수령함', tone: 'success' },
  LOCKED: { text: '입장 시작, 취소 불가', tone: 'neutral' },
  RETURN_REQUESTED: { text: '반품 요청', tone: 'warning' },
  RETURN_RECEIVED: { text: '반품 도착 확인 중', tone: 'warning' },
  DISPUTED: { text: '반품 확인 중(분쟁)', tone: 'warning' },
  CANCELLED: { text: '취소·환불 완료', tone: 'neutral' },
  REFUNDED: { text: '취소·환불 완료', tone: 'neutral' },
};

/** 항목 배지는 수령 방식과 함께 고른다(READY는 택배 '배송 준비', 현장 '수령 대기', 월렛 '사용 가능', openapi ShopOrderItemBrief). */
export function itemBadgeOf(status: string, fulfillment: ShopOrderDetail['fulfillment']): HistoryBadge {
  if (status === 'READY') {
    if (fulfillment === 'PICKUP') return { text: '수령 대기', tone: 'primary' };
    if (fulfillment === 'WALLET') return { text: '사용 가능', tone: 'success' };
  }
  return ITEM_STATUS[status] ?? { text: '상태 확인 중', tone: 'neutral' };
}

export const FULFILLMENT_TEXT: Record<ShopOrderDetail['fulfillment'], string> = {
  DELIVERY: '택배',
  PICKUP: '현장 수령',
  WALLET: '월렛 이용권',
};

export interface GoodsItemView {
  id: string;
  name: string;
  quantity: number;
  optionText: string;
  unitPrice: number | null;
  badge: HistoryBadge;
  shipmentText: string;
  pickedUpText: string;
  returnDueText: string;
}

// 생성 타입의 ShopOrderDetail은 allOf라 items가 목록용 Brief[]로 좁혀진다(상세 칸은 모두 선택이라 Brief를 ShopOrderItem으로 읽어도 된다).
export function goodsItemsOf(d: Pick<ShopOrderDetail, 'fulfillment'> & { items?: readonly ShopOrderItem[] }): GoodsItemView[] {
  return (d.items ?? []).map((it, i) => ({
    id: it.itemId || `item-${i}`,
    name: it.name,
    quantity: it.quantity,
    optionText: Object.entries(it.options ?? {})
      .map(([k, v]) => `${k} ${v}`)
      .join(' · '),
    unitPrice: typeof it.unitPrice === 'number' ? it.unitPrice : null,
    badge: itemBadgeOf(it.status, d.fulfillment),
    shipmentText: it.shipment
      ? [it.shipment.carrier, it.shipment.trackingNo].filter(Boolean).join(' ') || '송장 등록됨'
      : '',
    pickedUpText: it.pickedUpAt ? inKst(it.pickedUpAt) : '',
    returnDueText: it.returnDueAt ? `${inKst(it.returnDueAt)}까지` : '',
  }));
}

const REFUND_STATUS: Record<string, string> = {
  REQUESTED: '환급 요청',
  REFUND_PENDING: '환급 진행 중',
  REFUNDED: '환급 완료',
  VOIDED: '취소 무효',
};

export interface GoodsRefundView {
  id: string;
  refund: number;
  deducted: number;
  dueText: string;
  statusText: string;
  accountRequired: boolean;
}

export function goodsRefundsOf(d: Pick<ShopOrderDetail, 'refunds'>): GoodsRefundView[] {
  return (d.refunds ?? []).map((r, i) => ({
    id: r.cancellationId ?? `refund-${i}`,
    refund: r.refundAmount ?? 0,
    deducted: r.deductedShippingFee ?? 0,
    dueText: inKst(r.refundDueAt) || '—',
    statusText: REFUND_STATUS[r.status ?? ''] ?? '처리 중',
    accountRequired: r.refundAccountRequired === true,
  }));
}

/** 판매자 7항목. 상세 계약의 seller는 선택 칸이라 없으면 판매자 절을 그리지 않는다. */
export interface SellerView {
  legalName: string;
  representative: string;
  address: string;
  phone: string;
  email: string;
  businessNo: string;
  mailOrderNo: string;
}

export function sellerViewOf(seller: OrderDetail['seller'] | ShopOrderDetail['seller']): SellerView | null {
  if (!seller) return null;
  return {
    legalName: seller.legalName,
    representative: seller.representative || '—',
    address: seller.address || '—',
    phone: seller.phone || '—',
    email: seller.email || '—',
    businessNo: seller.businessRegNo || '—',
    mailOrderNo: seller.mailOrderReportNo || seller.exemptionBasis || '—',
  };
}

/** 배상금 안내(SCR-043). 금액과 상태, 계좌 입력이 필요한지를 보인다. */
export function compensationOf(d: Pick<OrderDetail, 'compensation'>): { amount: number; statusText: string; accountRequired: boolean } | null {
  const c = d.compensation;
  if (!c) return null;
  const statusText =
    c.status === 'ACCOUNT_PENDING' ? '계좌 입력 필요' : c.status === 'REQUESTED' ? '송금 요청됨' : c.status === 'PAID' ? '송금 완료' : c.status === 'FAILED' ? '송금 실패' : '진행 중';
  return { amount: c.amount ?? 0, statusText, accountRequired: c.status === 'ACCOUNT_PENDING' };
}

export function eventWhenText(d: Pick<OrderDetail, 'eventStartsAt'>): string {
  return inKst(d.eventStartsAt);
}

export function entryOpensText(d: Pick<OrderDetail, 'entryOpensAt'>): string {
  return inKst(d.entryOpensAt);
}

export function orderedText(d: Pick<OrderDetail | ShopOrderDetail, 'createdAt'>): string {
  return inKst(d.createdAt);
}

export function pickupWindowText(d: Pick<ShopOrderDetail, 'pickupWindow'>): string {
  const w = d.pickupWindow;
  if (!w?.startsAt && !w?.endsAt) return '';
  return `${inKst(w.startsAt) || '—'} ~ ${inKst(w.endsAt) || '—'}`;
}

export function purchaseConfirmedText(d: Pick<ShopOrderDetail, 'escrow' | 'purchaseConfirmedAt'>): string {
  if (!d.escrow) return '';
  return d.purchaseConfirmedAt ? `구매 확정 ${inKst(d.purchaseConfirmedAt)}` : '구매 확정 전(토스페이먼츠 이메일에서 확정)';
}
