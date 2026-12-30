// SCR-023 [상품 정산] 탭이 계약의 정산서를 화면 말로 바꾼다. 계산·지급은 payment-svc 몫이고,
// 이 화면은 목록·이의 제기만 부른다(openapi listPartnerProductSettlements·createPartnerSettlementDispute).
import type { SettlementStatement } from '@/shared/api/partner-live';
import { isAnswerLost, isConflict, problemMessage, problemName } from '../../../shared/api/problem.ts';

export const SETTLEMENT_STATUS_LABEL: Record<NonNullable<SettlementStatement['status']>, string> = {
  CALCULATED: '계산됨',
  NOTIFIED: '통지됨',
  DISPUTED: '이의 처리 중',
  CONFIRMED: '확정',
  HELD: '지급 보류',
  SCHEDULED: '지급 예정',
  FAILED: '지급 실패',
  PAID: '지급 완료',
  CARRIED_OVER: '다음으로 이월',
  SUPERSEDED: '새 판으로 바뀜',
};

export const SETTLEMENT_STATUS_BADGE: Record<NonNullable<SettlementStatement['status']>, string> = {
  CALCULATED: 'badge',
  NOTIFIED: 'badge badge-primary',
  DISPUTED: 'badge badge-warning',
  CONFIRMED: 'badge badge-success',
  HELD: 'badge badge-warning',
  SCHEDULED: 'badge badge-outline',
  FAILED: 'badge badge-danger',
  PAID: 'badge badge-success',
  CARRIED_OVER: 'badge',
  SUPERSEDED: 'badge',
};

export const HOLD_REASON_LABEL: Record<NonNullable<SettlementStatement['holdReason']>, string> = {
  KYC: 'KYC 확인 필요',
  ACCOUNT_CHANGE: '정산 계좌 변경 뒤 3영업일',
  BALANCE: '결제사 잔액 부족',
  ACCOUNT_MISMATCH: '결제사 정산 계좌 불일치',
  SALE_SUSPENDED: '판매 중지',
  RECALCULATION: '다시 계산 중',
};

export const PG_STORE_LABEL: Readonly<Record<string, string>> = {
  STANDARD: '토스페이먼츠 일반',
  ESCROW: '토스페이먼츠 에스크로',
  ONSITE: '토스페이먼츠 현장 단말기',
};

export const DISPUTE_REASONS: readonly { code: 'GROSS_AMOUNT' | 'REFUND_AMOUNT' | 'COMMISSION' | 'OFFSET' | 'OTHER'; label: string; help: string }[] = [
  { code: 'GROSS_AMOUNT', label: '판매 대금 차이', help: '승인된 결제 금액의 합이 판매 기록과 다릅니다' },
  { code: 'REFUND_AMOUNT', label: '환급 금액 차이', help: '취소·환불 금액의 합이나 공제가 다릅니다' },
  { code: 'COMMISSION', label: '중개수수료·부가세 차이', help: '적용한 수수료율이나 계산이 계약과 다릅니다' },
  { code: 'OFFSET', label: '미수금 상계 차이', help: '상계한 미수금의 금액이나 근거가 다릅니다' },
  { code: 'OTHER', label: '그 밖의 사유', help: '위에 없는 사유입니다. 설명을 적어야 보냅니다' },
];

/** 환급액에서 뺀 반품 배송비. 판매자 몫이라 지급액에 더한다. 있을 때만 부른다 */
export const returnFeeText = (value: number): string => `반품 배송비 +${won(value)}`;

/** '수기 조정 −₩20,000'. 조정이 있을 때만 부른다 */
export function adjustmentText(value: number): string {
  return `수기 조정 ${value < 0 ? '−' : '+'}${won(Math.abs(value))}`;
}

export function won(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `₩${Math.trunc(value).toLocaleString('ko-KR')}`;
}

export function periodText(s: SettlementStatement): string {
  if (!s.periodStart && !s.periodEnd) return '—';
  return `${s.periodStart ?? '—'} ~ ${s.periodEnd ?? '—'}`;
}

/**
 * 가장 최근 주에 낸 정산서의 지급액 합계(결제 상점마다 한 장이라 여럿일 수 있다). 새 판으로 바뀐 옛 판은 뺀다.
 * 정산서가 없으면 null이고, 모르는 금액이 섞이면 금액이 null이다.
 */
export function latestWeekPayout(statements: readonly SettlementStatement[]): { period: string; count: number; amount: number | null } | null {
  const current = statements.filter((s) => s.status !== 'SUPERSEDED' && s.periodStart);
  const start = current.map((s) => s.periodStart!).reduce((a, b) => (a > b ? a : b), '');
  const week = current.filter((s) => s.periodStart === start);
  if (week.length === 0) return null;
  const amounts = week.map((s) => s.payoutAmount);
  return { period: periodText(week[0]!), count: week.length, amount: amounts.every((a) => typeof a === 'number') ? amounts.reduce((sum, a) => sum + a, 0) : null };
}

export function statementTitle(s: SettlementStatement): string {
  if (s.pg === 'PORTONE') return '포트원';
  return s.pgStore ? (PG_STORE_LABEL[s.pgStore] ?? '토스페이먼츠 알 수 없는 상점') : '토스페이먼츠';
}

export function statusText(s: SettlementStatement): string {
  if (!s.status) return '—';
  if (s.status === 'HELD' && s.holdReason) return `${SETTLEMENT_STATUS_LABEL.HELD} · ${HOLD_REASON_LABEL[s.holdReason]}`;
  return SETTLEMENT_STATUS_LABEL[s.status];
}

export function statusBadge(s: SettlementStatement): string {
  return s.status ? SETTLEMENT_STATUS_BADGE[s.status] : 'badge';
}

/** 통지 뒤 2영업일 안. 날짜만 보고 화면에서 미리 막고, 서버가 다시 409로 막는다. */
export function canDispute(s: SettlementStatement, now: Date = new Date()): boolean {
  if (s.status !== 'NOTIFIED') return false;
  if (!s.disputeDueAt) return false;
  const due = new Date(s.disputeDueAt);
  return !Number.isNaN(due.getTime()) && now.getTime() <= due.getTime();
}

export function disputeDueText(s: SettlementStatement): string {
  if (!s.disputeDueAt) return '—';
  const d = new Date(s.disputeDueAt);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' }).format(d);
}

/** 이의가 받아들여지지 않은 까닭. 다시 읽어 '이의 처리 중'이면 부르는 쪽이 접수된 것으로 알린다 */
export function disputeFailureText(e: unknown): string {
  if (isAnswerLost(e)) return '답을 받지 못했습니다. 이의가 이미 접수됐을 수 있으니 목록에서 상태를 확인하고, 그대로면 다시 눌러 주세요.';
  if (isConflict(e) && problemName(e) === 'settlement-dispute-window-closed') return '이의를 낼 수 있는 기한이 끝났습니다.';
  if (isConflict(e)) return '정산서의 상태가 바뀌어 지금은 이의를 낼 수 없습니다. 목록에서 상태를 확인해 주세요.';
  return problemMessage(e, '이의를 내지 못했습니다. 사유와 설명을 확인해 주세요.');
}
