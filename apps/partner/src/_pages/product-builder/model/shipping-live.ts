// SCR-023 [배송·반품 처리]가 계약의 항목 상태를 화면 말로 바꾸고, 송장·반품 거절 입력을 먼저 검사한다.
// 실제 상태 전이는 서버가 한다(openapi putPartnerMerchOrderItemShipment·arrival-confirmation·arrival-rejection).
import type { MerchOrderItem } from '@/shared/api/partner-live';
import { isAnswerLost, isConflict, isForbidden, isNotFound, isPreconditionFailed, isRetentionEnded, isStillProcessing, problemMessage, problemName } from '../../../shared/api/problem.ts';
import { kstDate, kstDayLong } from '../../../shared/lib/kst.ts';

export const SHIP_STATUS_LABEL: Record<MerchOrderItem['status'], string> = {
  READY: '배송 준비',
  SHIPPED: '배송 중',
  DELIVERED: '배송 완료',
  PICKED_UP: '수령함',
  LOCKED: '잠김',
  RETURN_REQUESTED: '반품 요청',
  RETURN_RECEIVED: '반품 도착 확인',
  DISPUTED: '반품 확인 중(분쟁)',
  CANCELLED: '취소',
  REFUNDED: '환급됨',
};

export const SHIP_STATUS_BADGE: Record<MerchOrderItem['status'], string> = {
  READY: 'badge',
  SHIPPED: 'badge badge-primary',
  DELIVERED: 'badge badge-success',
  PICKED_UP: 'badge badge-success',
  LOCKED: 'badge',
  RETURN_REQUESTED: 'badge badge-warning',
  RETURN_RECEIVED: 'badge badge-warning',
  DISPUTED: 'badge badge-warning',
  CANCELLED: 'badge',
  REFUNDED: 'badge',
};

export const RETURN_REASON_LABEL: Record<'CHANGE_OF_MIND' | 'DEFECT_OR_MISMATCH', string> = {
  CHANGE_OF_MIND: '단순 변심',
  DEFECT_OR_MISMATCH: '상품 이상·설명과 다름',
};

export const CARRIERS: readonly { code: string; label: string }[] = [
  { code: 'CJ', label: 'CJ대한통운' },
  { code: 'HANJIN', label: '한진택배' },
  { code: 'LOTTE', label: '롯데택배' },
  { code: 'LOGEN', label: '로젠택배' },
  { code: 'POST', label: '우체국택배' },
];

export function carrierLabel(code: string | null | undefined): string {
  if (!code) return '—';
  return CARRIERS.find((c) => c.code === code)?.label ?? '그 밖의 택배사';
}

/** 송장 등록: 택배 배송이면서 배송 준비·배송 중일 때만(수령·반품 상태는 안 된다) */
/** 보내거나 건네기 전의 굿즈만 판매자가 취소한다. 부가 상품은 보낼 물건이 없다 */
export const canCancelUnavailable = (item: MerchOrderItem): boolean => item.status === 'READY' && item.fulfillment !== 'WALLET';

export function canRegisterInvoice(item: MerchOrderItem): boolean {
  return item.fulfillment === 'DELIVERY' && (item.status === 'READY' || item.status === 'SHIPPED');
}

/** 반품 도착 확인: 티켓 연동 상품이 아니며 반품 요청 상태일 때 */
export function canConfirmReturn(item: MerchOrderItem): boolean {
  return !item.ticketLinked && item.status === 'RETURN_REQUESTED';
}

/** 반품 송장 등록: 판매자가 부른 반품 택배의 송장(선택, ADR-0630). 도착을 확인하기 전까지 고칠 수 있다 */
export const canRegisterReturnInvoice = canConfirmReturn;

/** 반품 거절: 환급이 시작됐는지는 서버만 알아 서버의 답을 그대로 쓴다(ADR-0647) */
export const canRejectReturn = (item: Pick<MerchOrderItem, 'returnRejectable'>): boolean => item.returnRejectable;

const RETURN_REFUND_TEXT = {
  IN_PROGRESS: '환급하는 중입니다',
  WAITING_ACCOUNT: '구매자의 환불 계좌를 기다리는 중입니다',
  FAILED: '결제사가 환급을 거절해 PEAKET이 확인하는 중입니다. 판매자가 할 일은 없습니다',
} as const;

/** 끝나지 않은 반품 환급의 한 줄 */
export const returnRefundText = (item: Pick<MerchOrderItem, 'returnRefund'>): string | null => (item.returnRefund ? RETURN_REFUND_TEXT[item.returnRefund] : null);

/** 현장 수령 확인: 현장 수령 상품이면서 배송 준비(수령 전)일 때 */
export function canPickup(item: MerchOrderItem): boolean {
  return item.fulfillment === 'PICKUP' && item.status === 'READY';
}

export function recipientText(item: MerchOrderItem): string {
  if (!item.recipient) return '—';
  return `${item.recipient.nameMasked} · ${item.recipient.phoneMasked}`;
}

/** 구매자가 적은 옛 송장에는 택배사가 없다 */
export const returnTrackingText = (item: Pick<MerchOrderItem, 'returnTrackingCarrier' | 'returnTrackingNo'>): string =>
  [item.returnTrackingCarrier ? carrierLabel(item.returnTrackingCarrier) : '', item.returnTrackingNo].filter(Boolean).join(' ');

export function itemText(item: MerchOrderItem): string {
  const option = item.optionSummary ? ` · ${item.optionSummary}` : '';
  return `${item.productName}${option} · ${item.quantity}개`;
}

/** 배송지나 수거지(현장에서 받은 상품의 반품, ADR-0630)가 있는 주문인가. 볼 수 있는 기간인지는 주문 전체로 세므로 서버가 정한다 */
export function hasDeliveryAddress(item: MerchOrderItem): boolean {
  return item.fulfillment === 'DELIVERY' || (item.fulfillment === 'PICKUP' && item.recipient !== null);
}

/** 이 주문의 주소를 부르는 이름 */
export const addressName = (item: Pick<MerchOrderItem, 'fulfillment'>): '배송지' | '수거지' => (item.fulfillment === 'PICKUP' ? '수거지' : '배송지');

/** 배송지를 볼 수 있는 마지막 날. 서버의 끝은 그다음 날 0시다 */
export function viewableUntilText(item: Pick<MerchOrderItem, 'fulfillment'>, retentionEndsAt: string | null): string {
  if (retentionEndsAt === null) return item.fulfillment === 'PICKUP' ? '반품이 끝날 때까지' : '배송 완료 뒤 3개월까지';
  const lastMoment = new Date(Date.parse(retentionEndsAt) - 1);
  return `${kstDate(lastMoment).slice(0, 4)}년 ${kstDayLong(lastMoment)}까지`;
}

/** 배송지를 읽지 못한 까닭. 다시 읽어도 같은 답이면 다시 읽기를 권하지 않는다 */
export function addressFailure(e: unknown): { text: string; canRetry: boolean } {
  if (isRetentionEnded(e)) return { text: '배송지를 볼 수 있는 기간이 끝났습니다. 배송 완료 뒤 3개월까지만 볼 수 있습니다.', canRetry: false };
  if (isNotFound(e)) return { text: '볼 수 있는 배송지가 없습니다. 보내기 전에 취소됐거나 배송지가 남아 있지 않은 주문입니다.', canRetry: false };
  if (isForbidden(e)) return { text: '배송지를 볼 권한이 없습니다. 파트너 관리자에게 물어봐 주세요.', canRetry: false };
  return { text: '배송지를 불러오지 못했습니다. 다시 불러와 주세요.', canRetry: true };
}

/** 배송·반품 쓰기가 거절됐을 때의 글. 답을 듣지 못한 때(isAnswerLost)는 화면마다 다음에 할 일이 달라 부르는 쪽이 먼저 가른다 */
export function refusalText(e: unknown, fallback: string): string {
  if (isForbidden(e)) return '이 일을 할 권한이 없습니다. 파트너 관리자에게 물어봐 주세요.';
  if (isPreconditionFailed(e)) return '다른 사람이 이 주문을 먼저 고쳤습니다. 지금 송장을 확인하고, 그래도 바꾸려면 다시 눌러 주세요.';
  if (problemName(e) === 'merch-return-refund-started') return '반품 도착을 확인해 환급이 이미 시작됐습니다. 이제는 거절할 수 없습니다.';
  if (isConflict(e)) return '그사이 주문의 상태가 바뀌어 할 수 없습니다. 목록에서 지금 상태를 확인해 주세요.';
  return problemMessage(e, fallback);
}

/** 답을 듣지 못한 쓰기의 글. 처리됐을 수 있으므로 안 됐다고 하지 않는다 */
export function lostText(e: unknown, what: string): string {
  if (isStillProcessing(e)) return `앞서 보낸 ${what} 요청을 아직 처리하고 있습니다. 잠시 뒤 다시 눌러 주세요.`;
  return `${what} 요청의 답을 받지 못했습니다. 이미 처리됐을 수 있으니 목록에서 지금 상태를 확인하고, 그대로면 다시 눌러 주세요.`;
}

/** 현장 수령 확인의 실패. 물건을 내줘도 되는지가 까닭마다 다르다 */
export function pickupFailureText(e: unknown): string {
  if (isStillProcessing(e)) return '이 교환권을 아직 처리하고 있습니다. 물건을 내주지 말고 잠시 뒤 다시 확인해 주세요.';
  if (isAnswerLost(e)) return '교환권을 확인한 결과를 받지 못했습니다. 물건을 내주기 전에 같은 교환권으로 다시 확인해 주세요. 다시 보내도 두 번 처리되지 않습니다.';
  if (isForbidden(e)) return '현장 수령을 처리할 권한이 없습니다. 파트너 관리자에게 물어봐 주세요.';
  if (isConflict(e)) return '이미 수령했거나 취소된 주문의 교환권입니다. 물건을 이미 내줬는지 먼저 확인해 주세요.';
  return '맞는 교환권을 찾지 못했습니다. 값이 빠짐없이 들어갔는지, 우리 상품의 교환권인지 확인해 주세요.';
}

export interface InvoiceCheck {
  ok: boolean;
  errors: { carrier?: string; trackingNo?: string };
}

export function checkInvoice(carrier: string, trackingNo: string): InvoiceCheck {
  const errors: InvoiceCheck['errors'] = {};
  if (!/^[A-Z0-9_]{2,30}$/.test(carrier.trim())) errors.carrier = '택배사를 골라 주세요';
  if (!/^[0-9A-Za-z-]{8,30}$/.test(trackingNo.trim())) errors.trackingNo = '송장 번호는 영문·숫자·-로 8~30자입니다';
  return { ok: Object.keys(errors).length === 0, errors };
}

export interface RejectionCheck {
  ok: boolean;
  errors: { reasonCode?: string; evidence?: string };
}

/** 반품 거절 입력: 사유 둘 중 하나와 근거 1~1,000자. 근거에 연락처로 보이는 숫자가 있으면 막는다 */
export function checkRejection(reasonCode: string, evidence: string): RejectionCheck {
  const errors: RejectionCheck['errors'] = {};
  if (reasonCode !== 'DAMAGED_BY_BUYER' && reasonCode !== 'VALUE_LOST_BY_USE') errors.reasonCode = '거절 사유를 골라 주세요';
  const text = evidence.trim();
  if (text.length === 0) errors.evidence = '근거를 적어 주세요';
  else if (text.length > 1000) errors.evidence = '근거는 1,000자까지입니다';
  else if (/\d{2,3}-?\d{3,4}-?\d{4}/.test(text)) errors.evidence = '구매자의 연락처로 보이는 숫자는 적지 마세요';
  return { ok: Object.keys(errors).length === 0, errors };
}

/** 배송 명단 내려받기 사유(1~500자). */
export function checkExportReason(reason: string): string | null {
  const text = reason.trim();
  if (text.length === 0) return '다운로드 사유를 적어 주세요';
  if (text.length > 500) return '다운로드 사유는 500자까지입니다';
  return null;
}
