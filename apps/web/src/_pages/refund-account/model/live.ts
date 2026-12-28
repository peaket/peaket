// SCR-060 지연 환급 계좌 입력의 실제 API 값 해석(F-07-15 I-05).
// 취소 상세에서 화면이 쓰는 칸만 옮기고 계좌 원문 칸은 담지 않는다.
const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');
const intAtLeast0 = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);

export type CancellationStatus = 'REQUESTED' | 'REFUND_PENDING' | 'REFUNDED' | 'VOIDED';
const STATUSES: readonly CancellationStatus[] = ['REQUESTED', 'REFUND_PENDING', 'REFUNDED', 'VOIDED'];

export interface CancellationView {
  cancellationId: string;
  orderId: string;
  eventId: string;
  refundAmount: number;
  deductionAmount: number;
  /** 공제율(%). deductionBp ÷ 100 */
  deductionPercent: number;
  /** 뺀 금액의 이름. 없으면 '공제(n%)'다 */
  deductionLabel?: string;
  reason: string;
  status: CancellationStatus;
  /** 지금 계좌를 입력해야 한다 */
  form: boolean;
  done: boolean;
  createdAt: string;
}

/** 취소 상세를 화면 값으로 바꾼다. 금액·공제율·상태가 계약 밖이면 null이다 */
export function cancellationViewOf(raw: unknown): CancellationView | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  const refundAmount = intAtLeast0(v.refundAmount);
  const deductionAmount = intAtLeast0(v.deductionAmount);
  const deductionBp = intAtLeast0(v.deductionBp);
  const status = v.status as CancellationStatus;
  if (refundAmount === null || deductionAmount === null || deductionBp === null || deductionBp > 10_000) return null;
  if (!STATUSES.includes(status) || typeof v.refundAccountRequired !== 'boolean') return null;
  return {
    cancellationId: textOf(v.cancellationId),
    orderId: textOf(v.orderId),
    eventId: textOf(v.eventId),
    refundAmount,
    deductionAmount,
    deductionPercent: deductionBp / 100,
    reason: textOf(v.reason),
    status,
    form: status === 'REFUND_PENDING' && v.refundAccountRequired,
    done: status === 'REFUNDED',
    createdAt: textOf(v.createdAt),
  };
}

/**
 * 굿즈 주문의 환급 한 줄을 같은 화면 값으로 바꾼다. 계좌를 다시 받으면 서버가 새 취소 ID를 만들므로,
 * 주소의 ID가 이력에 없으면 지금 계좌를 기다리는 줄을 쓴다(옛 ID로 보내도 서버가 새 줄로 잇는다, ADR-0316)
 */
export function goodsRefundViewOf(order: unknown, cancellationId: string): CancellationView | null {
  const o = (typeof order === 'object' && order !== null ? order : {}) as Record<string, unknown>;
  const rows = (Array.isArray(o.refunds) ? o.refunds : []).filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null);
  const row = rows.find((r) => r.cancellationId === cancellationId) ?? rows.find((r) => r.refundAccountRequired === true) ?? (rows.length === 1 ? rows[0] : undefined);
  if (!row) return null;
  const view = cancellationViewOf({ ...row, cancellationId, orderId: o.orderId, deductionAmount: row.deductedShippingFee, deductionBp: 0, reason: '굿즈 취소·반품' });
  return view && { ...view, deductionLabel: '반품 배송비' };
}
