// 결제 도구 화면에 보이는 코드의 이름(payment §3·§4.1). 모르는 값은 '확인 필요'로 적는다.
const labelOf =
  (labels: Readonly<Record<string, string>>) =>
  (code: string | undefined): string =>
    code !== undefined && Object.hasOwn(labels, code) ? labels[code]! : '확인 필요';

export const domainLabel = labelOf({ TICKET: '티켓', GOODS: '굿즈', WALKUP: '매표소 판매' });
export const pgLabel = labelOf({ TOSS: '토스페이먼츠', PORTONE: '포트원', SIMULATOR: '시험용 결제사' });

/** 우리 원장의 결제 상태(payment-svc PAYMENT_LEDGER_STATUSES) */
export const paymentStatusLabel = labelOf({
  ACCEPTED: '결제 확인 중',
  AWAITING_DEPOSIT: '입금 대기',
  APPROVED: '승인',
  UNKNOWN: '상태 불명',
  FAILED: '실패',
  PARTIAL_CANCELED: '일부 취소',
  CANCELED: '전액 취소',
});
export const cancelStatusLabel = labelOf({ REQUESTED: '요청함', CANCEL_PENDING: '처리 중', CANCELED: '취소됨', FAILED: '실패' });
export const cancelFailLabel = labelOf({ REFUND_ACCOUNT_INVALID: '환불 계좌가 맞지 않음', SUPERSEDED: '새 시도로 바뀜' });
export const lookupOutcomeLabel = labelOf({ FOUND: '찾음', NOT_FOUND: '결제사에 없는 결제', UNAVAILABLE: '결제사가 답하지 않음', CIRCUIT_OPEN: '결제사 호출을 잠시 막음' });
/** 결제사가 답한 상태를 우리 말로 맞춘 값(QueryStatus) */
export const pgStatusLabel = labelOf({
  READY: '결제 전',
  IN_PROGRESS: '진행 중',
  APPROVED: '승인',
  PARTIAL_CANCELED: '일부 취소',
  CANCELED: '전액 취소',
  FAILED: '실패',
  EXPIRED: '만료',
  WAITING_FOR_DEPOSIT: '입금 대기',
});
