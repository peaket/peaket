// SCR-066 팬 조회에 보이는 서버 코드의 이름. 모르는 값은 코드를 그대로 보이지 않고 '확인 필요'로 적는다.
const labelOf =
  (labels: Readonly<Record<string, string>>, unknown = '확인 필요') =>
  (code: string): string =>
    Object.hasOwn(labels, code) ? labels[code]! : unknown;

/** 티켓 주문(purchase-svc ORDER_STATUSES)과 굿즈 주문(core-svc ShopOrderStatus)의 상태 */
export const orderStatusLabel = labelOf({
  CREATED: '결제 전',
  AUTHENTICATED: '결제 인증 마침',
  ACCEPTED: '결제 확인 중',
  RESERVED: '좌석 확보',
  AWAITING_DEPOSIT: '입금 대기',
  APPROVED: '결제됨·발권 중',
  UNKNOWN: '결제 상태 불명',
  CONFIRMED: '예매 확정',
  PAID: '결제 완료',
  FAILED: '결제 실패',
  COMPENSATED: '결제 되돌림',
  PARTIALLY_REFUNDED: '일부 환급',
  REFUNDED: '전액 환급',
  EXPIRED: '시간 초과',
});

/** 티켓 상태(ticket-svc TicketStatus) */
export const ticketStatusLabel = labelOf({
  ISSUED: '발권됨',
  ACTIVE: '입장 준비됨',
  TRANSFER_PENDING: '양도 수락 대기',
  CANCEL_REQUESTED: '취소 처리 중',
  REFUNDED: '환급됨',
  FLAGGED: '이상 표시',
  VOIDED: '무효',
});

/** 양도 요청 상태(ticket-svc TransferStatus) */
export const transferStatusLabel = labelOf({ OFFERED: '수락 대기', ACCEPTED: '수락함', REJECTED: '거절함', WITHDRAWN: '보낸 분이 거둠', EXPIRED: '기한 지남', RECLAIMED: '회수됨' });

/** 대기 참여 상태(queue-svc FanQueueStatus) */
export const queueStatusLabel = labelOf({ LOBBY: '대기실', WAITING: '순번 대기', BATCHING: '입장 차례', ADMITTED: '입장함', LEFT: '나감' });

export const restrictionReasonLabel = labelOf({ FRAUD: '부정 예매', ABUSE: '취소·양도 남용' }, '기타 사유');
export const providerLabel = labelOf({ KAKAO: '카카오', NAVER: '네이버', GOOGLE: '구글' }, '그 밖의 로그인');

/** 양도할 수 있는 표만 '가능'이다. 환급·무효로 끝난 표는 잠겨 있지 않아도 양도할 수 없다 */
export function transferabilityLabel(ticket: { status: string; transferLocked: boolean; holderIsPayer: boolean }): string {
  if (ticket.status === 'TRANSFER_PENDING') return '양도 진행 중';
  if (ticket.status !== 'ISSUED' && ticket.status !== 'ACTIVE') return '불가';
  if (ticket.transferLocked) return '잠김';
  return ticket.holderIsPayer ? '가능' : '불가(양도받은 표)';
}
