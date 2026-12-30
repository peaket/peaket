// SCR-066 팬 조회에 보이는 서버 코드의 이름. 모르는 값은 코드를 그대로 보이지 않고 '확인 필요'로 적는다.
const labelOf =
  (labels: Readonly<Record<string, string>>, unknown = '확인 필요') =>
  (code: string): string =>
    Object.hasOwn(labels, code) ? labels[code]! : unknown;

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
