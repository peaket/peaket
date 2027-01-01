// 매표소 화면의 글과 표시(docs/features/box-office.md §2.1·§5·§6.4)
import type { BoxOfficeBlocker, BoxOfficeInfo, BoxOfficeSeat, TicketReissueReason, WalkupCancelReason, WalkupSale } from '../../../shared/api/client.ts';
import { supportContactOf } from '../../../shared/lib/support-contact.ts';

export type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';

export const won = (amount: number): string => `${amount.toLocaleString('ko-KR')}원`;

/** 종이 표에 적는 안내(docs/features/box-office.md §7.1). 구매자에게 연락할 수 없으므로 미뤄지거나 취소됐을 때 할 일도 적는다 */
export const paperTicketNotices = (sellerName: string | undefined): string[] => [
  '이 종이가 입장권입니다. 복사한 표는 먼저 들어간 한 장만 입장합니다.',
  '잃어버리면 카드 영수증을 들고 매표소로 오세요.',
  '공연이 미뤄지면 바뀐 날짜에 이 표를 그대로 씁니다. 환불이나 취소 배상은 이 표와 카드 영수증을 준비해 PEAKET 고객센터로 문의해 주세요.',
  `문의는 ${supportContactOf()}`,
  '산 값보다 비싸게 되팔 수 없습니다.',
  sellerName === undefined ? '영수증이 아닙니다. 판매자와 결제 내용은 카드 영수증에 있습니다.' : `판매자 ${sellerName}. 영수증이 아닙니다. 결제 내용은 카드 영수증에 있습니다.`,
];

/** 초대권에 적는 안내(ADR-0712). 돈을 받지 않아 영수증과 환불 이야기가 없다 */
export const invitationTicketNotices = (): string[] => [
  '이 종이가 입장권입니다. 복사한 표는 먼저 들어간 한 장만 입장합니다.',
  '초대받은 분께 드린 표입니다. 팔거나 환불할 수 없습니다.',
  '잃어버리면 매표소에 이름을 말해 주세요.',
  '공연이 미뤄지면 바뀐 날짜에 이 표를 그대로 씁니다.',
  `문의는 ${supportContactOf()}`,
];

export const OFFICE_STATUS: Record<BoxOfficeInfo['status'], { label: string; tone: Tone }> = {
  DISABLED: { label: '쓰지 않음', tone: 'neutral' },
  READY: { label: '열기 전', tone: 'warning' },
  OPEN: { label: '판매 중', tone: 'success' },
  CLOSED: { label: '닫음', tone: 'neutral' },
};

export const BLOCKER_TEXT: Record<BoxOfficeBlocker, string> = {
  ONLINE_SALE_OPEN: '온라인 판매가 아직 끝나지 않았습니다',
  TOO_EARLY: '아직 매표소를 열 시각이 아닙니다',
  FAN_HOLDS_LEFT: '온라인에서 누군가 좌석을 잡고 있습니다. 끝나면 저절로 풀립니다',
  ORDERS_IN_PROGRESS: '온라인에서 결제 중인 주문이 남아 있습니다. 끝나면 저절로 풀립니다',
  SALE_STOPPED: '이 회차의 판매가 멈춰 있습니다. 파트너 담당자에게 확인해 주세요',
  EVENT_STARTED: '공연이 시작되어 더 팔 수 없습니다',
  PAYMENT_UNAVAILABLE: '결제 단말기를 쓸 수 없습니다. 파트너 담당자에게 확인해 주세요',
};

type SaleStatusInput = Pick<WalkupSale, 'status' | 'stopRequested' | 'ticketsReady' | 'printedAt' | 'refundStatus' | 'cardDeclinedAt'>;

/** 판매 한 줄의 상태 이름. 결과를 모르는 결제를 실패라고 말하지 않는다 */
export function saleStatusOf(sale: SaleStatusInput): { label: string; tone: Tone } {
  if (sale.status === 'HELD') return { label: '좌석 잡음', tone: 'primary' };
  if (sale.status === 'COLLECTING') return collectingStatusOf(sale);
  if (sale.status === 'RELEASED') return { label: '팔지 않음', tone: 'neutral' };
  if (sale.status === 'CANCELED') return canceledStatusOf(sale.refundStatus);
  if (!sale.ticketsReady) return { label: '표 만드는 중', tone: 'primary' };
  return sale.printedAt === undefined ? { label: '표 인쇄 전', tone: 'warning' } : { label: '판매 완료', tone: 'success' };
}

/** 거절돼도 단말기는 다른 카드를 기다린다. 그래서 끝난 판매처럼 말하지 않는다 */
function collectingStatusOf(sale: SaleStatusInput): { label: string; tone: Tone } {
  if (sale.stopRequested) return { label: '그만두는 중', tone: 'warning' };
  return sale.cardDeclinedAt !== undefined ? { label: '카드 거절됨', tone: 'danger' } : { label: '결제 확인 중', tone: 'warning' };
}

function canceledStatusOf(refund: WalkupSale['refundStatus']): { label: string; tone: Tone } {
  if (refund === 'DONE') return { label: '취소 · 환불 완료', tone: 'neutral' };
  if (refund === 'FAILED') return { label: '취소 · 환불 실패', tone: 'danger' };
  return { label: '취소 · 환불 중', tone: 'warning' };
}

/** 고를 수 있는 취소 까닭과 돌려줄 금액. 매표 담당은 자기가 방금 잘못 판 것만 취소한다 */
export function cancelReasonsOf(sale: Pick<WalkupSale, 'amount' | 'customerRefund'>, isSeller: boolean): readonly { code: WalkupCancelReason; label: string; detail: string }[] {
  const mistake = { code: 'MISTAKE', label: '잘못 팔았습니다', detail: `받은 돈 ${won(sale.amount)}을 모두 돌려줍니다` } as const;
  return isSeller ? [mistake] : [mistake, { code: 'CUSTOMER', label: '관객의 마음이 바뀌었습니다', detail: customerRefundTextOf(sale) }];
}

function customerRefundTextOf({ amount, customerRefund }: Pick<WalkupSale, 'amount' | 'customerRefund'>): string {
  if (customerRefund === undefined) return '취소 수수료가 있으면 빼고 돌려줍니다';
  const refund = won(customerRefund.amount);
  if (customerRefund.postponed) return `공연 날짜가 바뀌기 전에 산 표라 ${refund}을 모두 돌려줍니다`;
  const fee = amount - customerRefund.amount;
  return fee === 0 ? `취소 수수료 없이 ${refund}을 모두 돌려줍니다` : `취소 수수료 ${won(fee)}을 빼고 ${refund}을 돌려줍니다`;
}

export const REISSUE_REASONS: readonly { code: TicketReissueReason; label: string }[] = [
  { code: 'LOST', label: '잃어버림' },
  { code: 'DAMAGED', label: '찢어지거나 젖음' },
  { code: 'PRINT_FAILED', label: '인쇄가 잘못됨' },
];

export const seatNamesOf = (sale: Pick<WalkupSale, 'seats'>): string => sale.seats.map((s) => s.label).join(', ');

/** 시야 제한 좌석을 팔기 전에 손님에게 말하게 한다(ADR-0720). 그런 좌석이 없으면 undefined */
export function restrictedViewNotice(seats: readonly Pick<BoxOfficeSeat, 'label' | 'restrictedView'>[]): string | undefined {
  const labels = seats.filter((s) => s.restrictedView).map((s) => s.label);
  return labels.length === 0 ? undefined : `시야 제한 좌석: ${labels.join(', ')}. 무대 일부가 보이지 않을 수 있다고 먼저 알려 주세요`;
}

/** 종이 표의 좌석 이름 아래에 적는 글 */
export const RESTRICTED_VIEW_PAPER = '시야 제한 좌석입니다. 무대 일부가 보이지 않을 수 있습니다.';

/** 좌석이 있는 등급. 비싼 등급이 앞이다 */
export function tiersOf(seats: readonly BoxOfficeSeat[]): { name: string; price: number; count: number }[] {
  const tiers = new Map<string, { name: string; price: number; count: number }>();
  for (const { tierName, price } of seats) {
    const tier = tiers.get(tierName);
    if (tier) tier.count += 1;
    else tiers.set(tierName, { name: tierName, price, count: 1 });
  }
  return [...tiers.values()].sort((a, b) => b.price - a.price);
}
