// SCR-045 건의 대상·세부·결과 메모를 사람이 읽는 글로 바꾼다. 서버가 주는 ID와 영문 코드는 화면에 그대로 보이지 않는다.
// node --test가 이 파일만 읽으므로 런타임 의존을 두지 않는다(CaseView는 타입만 가져온다).
import type { CaseView } from './live';

type CaseKind = Pick<CaseView, 'kind' | 'category'>;

const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  // 이상 표시
  ENTRY_AFTER_CANCEL: '취소 뒤 입장',
  SUSPECT: '현장 확인 부정 의심',
  UNDETERMINED: '현장 확인 판단 불가',
  OVERRIDE_REVIEW: '예외 통과 사후 검토',
  // 환급
  REFUND: '취소 환급',
  DEDUCTION_GAP: '공제한 뒤 회차 취소로 생긴 차액',
  MERCH_RETURN: '굿즈 반품',
  // 매표소(당일 현장 판매)
  WALKUP_REFUND: '결제사가 거절한 매표소 환불',
  WALKUP_UNSETTLED: '끝나지 않은 매표소 판매',
  WALKUP_COMPENSATION: '종이 표로 접수한 회차 취소 배상',
  // 미발권·닫힌 주문 과금
  DEADLINE_EXCEEDED: '발권 기한 지남',
  AUTO_RETRY_STOPPED: '같은 오류로 자동 재시도 멈춤',
  APPROVED: '늦게 온 결제 승인',
  AWAITING_DEPOSIT: '늦게 온 입금 대기',
  // 남용 표시·소명
  CANCEL_COUNT: '고객 취소 수',
  ENTRY_SUSPECT: '현장 확인 부정 의심',
  RESTRICTION: '예매 제한 소명',
  RECLAIM: '양도 회수 소명',
  FRAUD_CASE: '부정 예매 소명',
  // 알림 미도달
  BOUNCED: '반송',
  COMPLAINED: '스팸 신고',
  DEAD: '최종 실패',
  EXPIRED: '보낼 기한 지남',
  RESEND_UNAVAILABLE: '다시 보내기 실패',
  // 승인 업무 실행 실패
  SYSTEM_FAULT_REFUND: '시스템 잘못 환불',
  DISCRETIONARY_WAIVER: '재량 면제',
  TRANSFER_RECLAIM: '양도 회수',
  MINOR_CONTRACT_CANCEL: '미성년자 계약 취소',
  PAYOUT_BATCH: '지급 묶음',
  SETTLEMENT_ADJUSTMENT: '정산서 수기 조정',
  COMMANDER_ROLE_CHANGE: '총괄 책임자 역할 변경',
  CONTRACT_TERMS_CHANGE: '계약 조건 변경',
  FRAUD_ACTION: '부정 예매 조치',
  BOOKING_RESTRICTION: '예매 제한',
  PAYMENT_REFUND_RESEND: '환불 다시 보내기',
  PAYMENT_LEDGER_CORRECTION: '원장 정리',
  // 문의 유형(팬 문의 화면의 이름)
  BOOKING_PAYMENT: '예매·결제',
  CANCEL_REFUND: '취소·환불',
  TRANSFER: '양도',
  ENTRY: '입장·현장',
  ACCOUNT: '계정',
  AUTOMATED_DECISION: '자동화된 결정 설명·재검토',
  SELLER_DISPUTE: '공연(판매자) 관련 분쟁',
  MERCH: '굿즈·상품',
  MODERATION_APPEAL: '게시물 조치 이의',
  RESALE_POST_REPORT: '외부 되팔이 게시물 신고',
  // 추가 검증 이의의 사유 범주
  RAPID_REQUESTS: '짧은 시간 많은 요청',
  DEVICE_HISTORY: '이 기기의 이용 기록',
  NETWORK: '접속 환경',
  INTERACTION: '화면 조작 모양',
  HUMAN_CHECK: '사람 확인 결과',
  SHARED_PATTERN: '여러 계정에서 같은 모양',
  // 그 밖
  SETTLEMENT: '정산',
  EVENT_CANCELLATION: '회차 취소 요청',
  UNREPORTED_AT_CLOSE: '입장 마감 때 기록 미보고',
  REPORT_OVERDUE: '다음 날까지 전송 실패',
  NO_SEAT: '돌려줄 좌석 없음',
  ENTRY_STARTED: '입장이 이미 시작됨',
};

/** 신고 이유 8종(후기 신고 화면과 같은 이름). 조치할 때 고르는 위반 유형도 이 여덟이다 */
export const REPORT_REASONS: Readonly<Record<string, string>> = {
  SCALPING: '암표·부정판매',
  MACRO: '매크로·부정 예매 프로그램',
  ABUSE: '욕설·비방·혐오 표현',
  RIGHTS: '개인정보 노출·명예훼손',
  ILLEGAL_FILMING: '음란물·불법 촬영물',
  SPAM: '광고·도배',
  OFF_TOPIC: '공연과 관계없는 내용',
  OTHER: '기타',
};

export const reportReasonText = (code: string): string => REPORT_REASONS[code] ?? '기타';

/** 상세의 '세부' 글. 세부가 없으면 '—', 모르는 코드면 '기타' */
export function categoryText({ kind, category }: CaseKind): string {
  if (category === '') return '—';
  // 같은 코드가 종류마다 뜻이 다르다
  if (category === 'COMPENSATION') return kind === 'REFUND_FAILED' ? '발권 전 결제 취소 실패' : '회차 취소 배상';
  if (kind === 'CONTENT_REPORT' || kind === 'RIGHTS_REQUEST') return reportReasonText(category);
  return CATEGORY_LABELS[category.replace(/^REASON_CATEGORY_/, '')] ?? '기타';
}

const TARGET_NOUNS: Readonly<Record<string, string>> = {
  UNKNOWN_PAYMENT: '결제',
  TICKET_NOT_ISSUED: '주문',
  CHARGED_ON_CLOSED_ORDER: '주문',
  REFUND_FAILED: '취소',
  REFUND_ACCOUNT_PENDING: '취소',
  COMPENSATION_PENDING: '배상',
  ABUSE_FLAG: '계정',
  APPEAL: '소명',
  DISPUTE: '문의',
  INQUIRY: '문의',
  MINOR_CONTRACT_CANCEL: '문의',
  CONTENT_REPORT: '후기',
  RIGHTS_REQUEST: '후기',
  VERIFICATION_APPEAL: '이의',
  JUDGEMENT_PENDING: '회차 취소 요청',
  NOTIFICATION_UNDELIVERED: '알림',
  SETTLEMENT_ADJUSTMENT_SUGGESTED: '정산서',
  STATEMENT_DISPUTE: '정산서',
  SELLER_KYC_REQUIRED: '판매자',
  PAYOUT_ERROR: '지급',
  PAYOUT_FAILED: '지급',
  PAYOUT_DELAYED: '지급',
  PORTONE_PAYOUT_EXECUTION: '지급 묶음',
  PORTONE_LEDGER_MISMATCH: '포트원 지급',
  SCANNER_UNREPORTED: '스캐너',
  APPROVAL_EXECUTION_FAILED: '승인 업무',
  RETURN_DELAYED: '반품 상품',
  FRAUD_OBJECTION_COMPENSATION: '티켓',
};

function targetNounOf({ kind, category }: CaseKind): string {
  if (category === 'WALKUP_UNSETTLED') return '회차';
  if (category === 'MERCH_RETURN') return '반품 상품';
  if (kind === 'REFUND_FAILED' && category === 'COMPENSATION') return '주문';
  if (kind === 'FLAGGED') return category === 'ENTRY_AFTER_CANCEL' ? '취소' : '이상 표시';
  return TARGET_NOUNS[kind] ?? '대상';
}

/** 대상이 주문인 건의 주문 번호. 결제나 취소가 대상인 건은 주문을 알 수 없어 null이다 */
export const orderIdOf = (c: Pick<CaseView, 'kind' | 'category' | 'targetRef'>): string | null => (c.targetRef !== '' && targetNounOf(c) === '주문' ? c.targetRef : null);

const SHORT_REF = 8;
const tailOf = (ref: string): string => (ref.length > SHORT_REF ? `…${ref.slice(-6)}` : ref);
const STORE_NAMES: Readonly<Record<string, string>> = { 'TOSS:STANDARD': '토스페이먼츠 일반 상점', 'TOSS:ESCROW': '토스페이먼츠 에스크로 상점', 'TOSS:ONSITE': '토스페이먼츠 현장 단말기 상점', 'PORTONE:STANDARD': '포트원' };

/** 건의 대상. 무엇의 번호인지와 끝자리만 보인다(d5 §7.6 '대상(가림)'). 전체 번호는 상세의 [번호 복사]로 옮긴다 */
export function targetText({ kind, category, targetRef }: Pick<CaseView, 'kind' | 'category' | 'targetRef'>): string {
  if (targetRef === '') return '—';
  if (kind === 'PG_BALANCE_MISMATCH') return STORE_NAMES[targetRef] ?? '결제 상점';
  // 전산망 전송 실패의 대상은 '전송일:회차 ID'다
  const report = kind === 'KOPIS_REPORT_FAILED' ? /^(\d{4}-\d{2}-\d{2}):(.+)$/.exec(targetRef) : null;
  if (report) return `${report[1]} 전송 · 회차 ${tailOf(report[2] ?? '')}`;
  return `${targetNounOf({ kind, category })} ${tailOf(targetRef)}`;
}

const NOTE_PREFIXES: readonly { prefix: string; label: string }[] = [
  { prefix: 'system-refund:', label: '시스템 잘못 환불 요청' },
  { prefix: 'cancellation-decision:VOID:', label: '취소 무효 확정' },
  { prefix: 'cancellation-decision:REFUND:', label: '환급 요청' },
];

/** 결과 메모. 서버가 처리 종류를 적으려고 앞에 붙인 코드를 이름으로 바꾼다 */
export function resultNoteText(note: string): string {
  const found = NOTE_PREFIXES.find(({ prefix }) => note.startsWith(prefix));
  return found ? `${found.label}: ${note.slice(found.prefix.length)}` : note;
}

export interface CaseLink {
  readonly to: string;
  readonly label: string;
}

const isCsRole = (role: string): boolean => role === 'cs_agent' || role === 'cs_lead';

/** 이 건을 처리하는 다른 화면. 이 역할이 열 수 없거나 그런 화면이 없으면 null이다 */
export function caseLinkOf({ kind, category, targetRef }: Pick<CaseView, 'kind' | 'category' | 'targetRef'>, role: string): CaseLink | null {
  if (category === 'WALKUP_REFUND') return isCsRole(role) ? null : { to: '/cs/approvals', label: '결제 도구에서 확인하고 다시 보내기' };
  if (kind === 'JUDGEMENT_PENDING') return { to: `/cancellations/${targetRef}`, label: '회차 취소 판정 열기' };
  if (kind === 'APPROVAL_EXECUTION_FAILED') return { to: `/cs/approvals/${targetRef}`, label: '승인 업무 열기' };
  if (kind === 'SETTLEMENT_ADJUSTMENT_SUGGESTED' && role === 'cs_lead') return { to: '/cs/approvals', label: '승인 업무에서 수기 조정 요청하기' };
  const isPayout = ['SELLER_KYC_REQUIRED', 'PAYOUT_ERROR', 'PAYOUT_FAILED', 'PAYOUT_DELAYED', 'PORTONE_PAYOUT_EXECUTION', 'PORTONE_LEDGER_MISMATCH', 'PG_BALANCE_MISMATCH'].includes(kind);
  return isPayout && !isCsRole(role) ? { to: '/settlements', label: '정산 지급 열기' } : null;
}
