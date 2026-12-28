// CS 건 종류의 이름(docs/design/d5-screen-blueprint.md §7.6 건 종류 표). CS 처리함과 팬 조회가 같은 이름을 쓰게 한곳에 둔다.
const KIND_LABELS: Readonly<Record<string, string>> = {
  UNKNOWN_PAYMENT: '결제 상태 불명',
  TICKET_NOT_ISSUED: '결제 뒤 미발권',
  CHARGED_ON_CLOSED_ORDER: '닫힌 주문에 과금',
  REFUND_FAILED: '환급 실패',
  FLAGGED: '이상 표시',
  REFUND_ACCOUNT_PENDING: '환불 대기',
  COMPENSATION_PENDING: '배상 대기',
  ABUSE_FLAG: '남용 표시',
  APPEAL: '소명',
  DISPUTE: '분쟁 접수',
  INQUIRY: '문의',
  CONTENT_REPORT: '게시물 신고',
  RIGHTS_REQUEST: '권리 침해 삭제 요청',
  VERIFICATION_APPEAL: '추가 검증 이의',
  JUDGEMENT_PENDING: '판정 대기',
  NOTIFICATION_UNDELIVERED: '알림 미도달',
  // 대사 미완 결제가 풀린 뒤의 정산 조정 제안(ADR-0380 결정 7). 화면 이름은 [가정]
  SETTLEMENT_ADJUSTMENT_SUGGESTED: '정산 조정 제안',
  STATEMENT_DISPUTE: '정산 이의',
  MINOR_CONTRACT_CANCEL: '미성년자 계약 취소',
  SELLER_KYC_REQUIRED: 'KYC 필요',
  PAYOUT_ERROR: '지급 요청 오류',
  PAYOUT_FAILED: '지급 요청 실패',
  PAYOUT_DELAYED: '지급 요청 지연',
  PORTONE_PAYOUT_EXECUTION: '포트원 일괄 지급 실행',
  PORTONE_LEDGER_MISMATCH: '포트원 원장 불일치',
  PG_BALANCE_MISMATCH: '결제사 잔액 대사 차이',
  SCANNER_UNREPORTED: '미보고 스캐너',
  KOPIS_REPORT_FAILED: '전산망 전송 실패',
  APPROVAL_EXECUTION_FAILED: '승인 업무 실행 실패',
  RETURN_DELAYED: '반품 처리 지연',
  FRAUD_OBJECTION_COMPENSATION: '부정 예매 이의 보상',
};

/** 건 종류 이름(d5 §7.6 건 종류 표). 모르는 값은 '기타 건' */
export function kindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? '기타 건';
}
