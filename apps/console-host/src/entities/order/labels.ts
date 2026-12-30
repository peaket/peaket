// 주문 상태의 이름. 티켓 주문(purchase-svc ORDER_STATUSES)과 굿즈 주문(core-svc ShopOrderStatus)이 함께 쓴다.
// 팬 조회(SCR-066)와 감사 화면의 주문 이력(SCR-031)이 같은 이름으로 보인다. 모르는 값은 코드를 그대로 보이지 않는다.
const ORDER_STATUS_LABELS: Readonly<Record<string, string>> = {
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
};

export const orderStatusLabel = (code: string): string => (Object.hasOwn(ORDER_STATUS_LABELS, code) ? ORDER_STATUS_LABELS[code]! : '확인 필요');
