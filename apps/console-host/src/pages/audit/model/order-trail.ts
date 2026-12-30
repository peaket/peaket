// SCR-031 '주문 이력' 탭: 주문 하나의 상태 변화·결제 시도·취소·좌석 기록을 한 시간 줄로 합친다(control-tower §7, ADR-0679).
import { orderStatusLabel } from '@/entities/order';
import type { OpsOrderTrail } from '@peaket/api-client/model';

export interface TrailLine {
  key: string;
  occurredAt: string;
  what: string;
  detail: string;
  /** FAN 예매한 사람, ADMIN 관리 계정, OTHER 같은 좌석을 잡거나 산 다른 사람, SYSTEM 자동 */
  who: 'FAN' | 'ADMIN' | 'OTHER' | 'SYSTEM';
  actorId: string | null;
}

/** 상태가 그대로인 전이는 이름만으로 무슨 일인지 알 수 없다(docs/planning/03 §2.4) */
const SAME_STATUS_LABELS: Record<string, string> = { T2: '결제를 다시 시도함', T19: '발권을 다시 시도함', T25: '공제한 돈을 더 돌려줌', T26: '공제한 돈을 더 돌려줌' };
const CANCEL_REASONS: Record<string, string> = {
  USER: '예매한 사람이 취소',
  EVENT_CANCELLED: '회차 취소',
  EVENT_POSTPONED: '회차 연기',
  ACCOUNT_WITHDRAWAL: '회원 탈퇴',
  EXCEPTION: '예외 환불',
  MINOR_CONTRACT_CANCEL: '미성년자 계약 취소',
  FRAUD: '부정 예매 조치',
};
const PG_LABELS: Record<string, string> = { TOSS: '토스페이먼츠', PORTONE: '포트원', SIMULATOR: '결제사 흉내' };
const HOLD_ENDS: Record<string, string> = { HELD: '지금 잡고 있음', RELEASED: '놓음', EXPIRED: '시간이 지나 풀림' };
const SALE_STATES: Record<string, string> = { PENDING: '결제 중', SOLD: '팔림', RETURNED: '취소되어 다시 판매' };

const won = (n: number): string => `${n.toLocaleString('ko-KR')}원`;
type Of<K extends 'statusChanges' | 'paymentAttempts' | 'cancellations' | 'seatUses'> = OpsOrderTrail[K][number];

const statusLine = (c: Of<'statusChanges'>): TrailLine => {
  const to = orderStatusLabel(c.toStatus);
  return {
    key: `status-${c.seq}`,
    occurredAt: c.occurredAt,
    what: c.fromStatus === c.toStatus ? (SAME_STATUS_LABELS[c.cause] ?? to) : c.fromStatus === null ? '주문을 만듦' : `주문 상태: ${to}`,
    detail: c.fromStatus === null || c.fromStatus === c.toStatus ? '' : `${orderStatusLabel(c.fromStatus)}에서 바뀜`,
    who: c.actorKind,
    actorId: c.actorId,
  };
};
const paymentLine = (a: Of<'paymentAttempts'>, i: number): TrailLine => ({
  key: `payment-${i}`,
  occurredAt: a.createdAt,
  what: `결제창을 엶(${PG_LABELS[a.pg] ?? '그 밖의 결제사'})`,
  detail: a.acceptedAt === null ? '결제를 마치지 않음' : '결제를 접수함',
  who: 'FAN',
  actorId: null,
});
const cancelLine = (c: Of<'cancellations'>, i: number): TrailLine => ({
  key: `cancel-${i}`,
  occurredAt: c.requestedAt,
  what: `표 취소 접수(${CANCEL_REASONS[c.reason] ?? '그 밖의 까닭'})`,
  detail: `공제 ${won(c.deductionAmount)}, 환급 ${won(c.refundAmount)}`,
  who: 'SYSTEM',
  actorId: null,
});

/** 좌석 이름을 모르면 ID 끝자리로 가른다 */
const seatName = (u: Of<'seatUses'>): string => u.seatLabel ?? `좌석 …${u.seatId.slice(-6)}`;

function seatLine(u: Of<'seatUses'>, i: number, { accountId, orderId }: OpsOrderTrail['order']): TrailLine {
  const isMine = u.kind === 'SALE' ? u.orderId === orderId : u.accountId === accountId;
  return {
    key: `seat-${i}`,
    occurredAt: u.occurredAt,
    what: `${seatName(u)} ${u.kind === 'SALE' ? '판매 자리를 차지함' : '좌석을 잡음'}`,
    detail: (u.kind === 'SALE' ? SALE_STATES[u.status] : HOLD_ENDS[u.status]) ?? '',
    who: isMine ? 'FAN' : 'OTHER',
    actorId: u.accountId,
  };
}

/** 오래된 것부터. 같은 시각이면 좌석 → 결제 → 상태 → 취소 차례다(실제로 일어나는 차례) */
export function trailLinesOf({ order, statusChanges, paymentAttempts, cancellations, seatUses }: OpsOrderTrail): TrailLine[] {
  return [...seatUses.map((u, i) => seatLine(u, i, order)), ...paymentAttempts.map(paymentLine), ...statusChanges.map(statusLine), ...cancellations.map(cancelLine)].sort(
    (a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt),
  );
}

const ORDER_REF = /^(\d{13}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;
/** 붙여 넣은 글에서 빈칸과 예매번호 사이의 줄표를 뺀다. 번호 모양이 아니면 null */
export function orderRefOf(typed: string): string | null {
  const trimmed = typed.trim();
  const digits = trimmed.replace(/[\s-]/g, '');
  const ref = /^\d{13}$/.test(digits) ? digits : trimmed;
  return ORDER_REF.test(ref) ? ref : null;
}
