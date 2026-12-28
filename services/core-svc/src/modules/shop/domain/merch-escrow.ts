// 굿즈 택배 주문의 결제대금예치(ADR-0632, POL-014, planning/03 §1.4). 규칙만 있고 저장소와 결제사를 모른다.
// 택배 주문은 모두 예치 상점으로 결제하지만, 예치는 구매자가 결제창에서 고른 때만 걸린다. 걸렸는지는 결제한 뒤 결제사에서 읽어야 안다.
import type { MerchPgStore } from './merch.js';

/** 예치 거래가 진행 중일 때 다시 보는 간격 [가정] */
export const ESCROW_POLL_MS = 60 * 60 * 1000;
/** 결제사나 payment-svc의 답을 못 들었을 때 다시 보는 간격 [가정] */
export const ESCROW_RETRY_MS = 10 * 60 * 1000;
/** 사람이 볼 거래(구매자의 취소 신청, 우리가 모르는 취소)를 다시 보는 간격 [가정] */
export const ESCROW_ATTENTION_MS = 24 * 60 * 60 * 1000;

export interface EscrowOrder {
  readonly pgStore: MerchPgStore;
  readonly purchaseConfirmedAt: Date | null;
  /** 구매자가 예치를 골랐다. 결제사에서 읽기 전에는 거짓이다 */
  readonly escrow?: boolean;
  /** 예치를 골랐는지 결제사에서 처음 읽은 때 */
  readonly escrowCheckedAt?: Date | null;
}

/** 구매 확정을 기다리는 주문인가. 예치를 골랐는지 아직 모르면 고른 것으로 본다 */
export const awaitsPurchaseConfirmation = (o: EscrowOrder): boolean => o.pgStore === 'ESCROW' && o.purchaseConfirmedAt === null && (o.escrow === true || !o.escrowCheckedAt);

export interface EscrowShipment {
  readonly itemId: string;
  readonly productId: string;
  readonly carrier: string;
  readonly trackingNumber: string;
  readonly shippedAtMs: number;
}

export interface EscrowSnapshot {
  readonly state: 'NOT_USED' | 'IN_PROGRESS' | 'CANCEL_REQUESTED' | 'CONFIRMED' | 'CANCELED';
  readonly confirmedAtMs?: number | undefined;
  readonly shipments: readonly { readonly itemId: string; readonly completedAtMs?: number | undefined; readonly rejectedCode?: string | undefined }[];
}

export interface EscrowDue {
  readonly orderId: string;
  readonly shipments: readonly EscrowShipment[];
}

/** 결제사의 답으로 바꿀 것 */
export interface EscrowUpdate {
  readonly escrow: boolean;
  readonly confirmedAt: Date | null;
  /** 배송이 끝난 항목과 그때. 배송 중인 항목만 배송 완료로 바꾼다 */
  readonly delivered: readonly { readonly itemId: string; readonly at: Date }[];
  /** 다시 볼 때. null이면 더 보지 않는다 */
  readonly nextAt: Date | null;
}

export function escrowUpdateOf(due: EscrowDue, s: EscrowSnapshot, nowMs: number): EscrowUpdate {
  if (s.state === 'NOT_USED') return { escrow: false, confirmedAt: null, delivered: [], nextAt: null };
  const confirmedAt = s.state === 'CONFIRMED' && s.confirmedAtMs !== undefined ? new Date(s.confirmedAtMs) : null;
  const completedAt = new Map(s.shipments.map((x) => [x.itemId, x.completedAtMs]));
  // 구매를 확정했으면 받은 것이다. 배송 추적의 완료 기록이 없으면 확정한 때를 받은 때로 본다
  const delivered = due.shipments.flatMap(({ itemId }) => {
    const at = completedAt.get(itemId) ?? confirmedAt?.getTime();
    return at === undefined ? [] : [{ itemId, at: new Date(at) }];
  });
  const waitMs = s.state === 'IN_PROGRESS' ? ESCROW_POLL_MS : ESCROW_ATTENTION_MS;
  return { escrow: true, confirmedAt, delivered, nextAt: confirmedAt ? null : new Date(nowMs + waitMs) };
}

/** payment-svc SyncEscrow. 답을 모르면 던진다 */
export interface MerchEscrowPort {
  sync(orderId: string, shipments: readonly EscrowShipment[]): Promise<EscrowSnapshot>;
}

export interface MerchEscrowStore {
  /** 볼 때가 된 주문(결제됨, 예치 상점, 구매 확정 전, 끝나지 않은 항목이 있음)과 그 주문의 보낸 항목 */
  due(nowMs: number, limit: number): Promise<EscrowDue[]>;
  apply(orderId: string, update: EscrowUpdate, nowMs: number): Promise<void>;
  /** 답을 듣지 못했다. 바꾸지 않고 다시 볼 때만 미룬다 */
  postpone(orderId: string, untilMs: number): Promise<void>;
}
