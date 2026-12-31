// 계정 병합 확인(CheckAccountMerge)의 purchase-svc 판정 규칙과 읽기 포트(docs/features/identity.md §2.1 '계정 병합의 첫 구현', POL-034, I-T31).
// 계약: docs/api/proto/peaket/purchase/v1/account.proto AccountMergeCheckService. 두 계정을 같은 규칙으로 본다(흡수 계정 사유를 따로 표시하지 않는다).
// - SEAT_HOLD: 홀드 원장(seat_hold)의 HELD·FAN 행을 (계정, 회차)로 묶어 가장 늦은 원장 만료 + 1회 연장 길이 > 지금.
//   원장은 연장을 적지 않고(연장 Lua는 Stream 항목을 내지 않는다) 팔린 좌석 홀드는 HELD로 남아, 연장 여유를 더해 막는 쪽으로 센다.
// - PURCHASE_SESSION: 원장 FAN 행(상태 무관)에 적힌 구매 세션이 좌석 Redis에 살아 있음(계정 같음, 최대 체류 > 지금). 좌석을 잡지 않은 빈 세션은 못 본다.
// - PAYMENT_PENDING_ORDER: 결제 대기 여섯 상태의 주문(탈퇴 참여자의 '열린 주문'과 같은 여섯, APPROVED는 결제사 승인이 끝나 뺀다).
// 우선 구매 보류(PRIORITY)는 온세일 홀드가 아니고 권리가 결제자(대표 쪽)에 있어 세지 않는다.
import type { OrderStatus } from './order.js';

export type MergeBlockReason = 'SEAT_HOLD' | 'PURCHASE_SESSION' | 'PAYMENT_PENDING_ORDER';

export interface MergeBlock {
  readonly reason: MergeBlockReason;
  /** 그 사유가 걸린 계정(대표나 흡수) */
  readonly accountId: string;
  /** SEAT_HOLD·PURCHASE_SESSION이면 회차 ID, PAYMENT_PENDING_ORDER면 주문 ID */
  readonly refId: string;
}

/** 결제 대기로 세는 주문 상태 여섯(결제 승인 전 다섯과 가상계좌 입금 대기) */
export const MERGE_PAYMENT_PENDING_STATUSES: readonly OrderStatus[] = ['CREATED', 'AUTHENTICATED', 'ACCEPTED', 'RESERVED', 'UNKNOWN', 'AWAITING_DEPOSIT'];

/** 결제가 끝난 주문. 그 주문의 홀드는 이미 산 좌석이라 병합을 막지 않는다(홀드 원장에는 팔렸다는 상태가 없어 만료까지 HELD로 남는다) */
export const MERGE_SOLD_STATUSES: readonly OrderStatus[] = ['APPROVED', 'CONFIRMED', 'PARTIALLY_REFUNDED', 'REFUNDED'];

/** 사유마다 돌려주는 블록 수 상한 [가정]. 두 계정을 합친 수이고, identity는 사유가 있는지만 쓴다 */
export const MERGE_BLOCKS_PER_REASON_MAX = 100;

/** 원장에서 후보를 찾는 창 [가정]: 잡은 때가 지금 − 2시간보다 뒤인 행만 본다. 구매 세션 최대 체류(POL-009)보다 넉넉하다. 판정 경계가 아니라 후보를 줄이는 값이다 */
export const MERGE_LEDGER_WINDOW_MS = 2 * 60 * 60_000;

/** 원장 HELD·FAN 행을 (계정, 회차)로 묶은 것. latestExpiresAtMs = 그 묶음의 가장 늦은 원장 만료 */
export interface MergeHeldHold {
  readonly accountId: string;
  readonly eventId: string;
  readonly latestExpiresAtMs: number;
}

/** 원장 FAN 행(상태 무관)의 겹침 없는 (계정, 회차, 구매 세션) */
export interface MergeSessionCandidate {
  readonly accountId: string;
  readonly eventId: string;
  readonly sessionId: string;
}

export interface MergePendingOrder {
  readonly accountId: string;
  readonly orderId: string;
}

/** 세션 저장소가 읽은 구매 세션에서 판정에 쓰는 칸 */
export interface MergeSessionState {
  readonly accountId: string;
  readonly eventId: string;
  readonly maxStayUntilMs: number;
}

/** 세션 저장소에서 쓰는 것만(운영은 inventory RedisPurchaseSessionStore, 시험은 MemoryPurchaseSessionStore가 모양으로 맞는다) */
export interface MergeSessionReads {
  read(sessionId: string): Promise<MergeSessionState | undefined>;
}

/** 읽기 포트(메모리·Drizzle 둘이 같은 계약을 통과한다, test/account-merge-reads-contract.ts). 계정 ID는 소문자 UUID */
export interface AccountMergeReads {
  /** held_at > sinceMs이고 HELD·FAN이며 결제가 끝난 주문(MERGE_SOLD_STATUSES)의 것이 아닌 행을 (계정, 회차)로 묶어 가장 늦은 expires_at. 계정·회차 오름차순. 만료는 판정하지 않는다 */
  heldHolds(i: { readonly accountIds: readonly string[]; readonly sinceMs: number }): Promise<readonly MergeHeldHold[]>;
  /** held_at > sinceMs이고 FAN이며 purchase_session_id가 있는 행의 겹침 없는 (계정, 회차, 세션). 상태 무관 */
  sessionCandidates(i: { readonly accountIds: readonly string[]; readonly sinceMs: number }): Promise<readonly MergeSessionCandidate[]>;
  /** 그 계정의 MERGE_PAYMENT_PENDING_STATUSES 주문을 주문 ID 오름차순으로 limit개까지 */
  pendingOrders(i: { readonly accountId: string; readonly limit: number }): Promise<readonly MergePendingOrder[]>;
  /** accountIds의 주문 가운데 '내 주문'에 보이는 것(historyVisible)의 수 */
  visibleOrderCount(i: { readonly accountIds: readonly string[] }): Promise<number>;
}

/** 구매 세션이 살아 있는가: 세션이 있고, 원장 행의 계정과 같고, 최대 체류가 지금보다 뒤다(유휴 시한은 보지 않는다: 정리 전의 짧은 틈은 막는 쪽) */
export function mergeSessionAlive(c: MergeSessionCandidate, s: MergeSessionState | undefined, nowMs: number): boolean {
  return s !== undefined && s.accountId === c.accountId && s.maxStayUntilMs > nowMs;
}

/** 소문자 UUID 글자 순(PostgreSQL uuid 정렬과 같다) */
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 읽은 것을 막는 사유 목록으로 묶는다. 순서: SEAT_HOLD 전부 → PURCHASE_SESSION 전부 → PAYMENT_PENDING_ORDER 전부(계약 enum 차례).
 * 사유 안에서는 대표 계정 먼저, 그다음 흡수 계정(계정 ID 순이 아니라 역할 순), 계정 안에서는 ref_id 오름차순.
 * 사유마다 두 계정을 합쳐 상한까지 자른다(합계로 자르지 않는다). 세션 생존은 부르는 쪽이 mergeSessionAlive로 판정해 넘긴다.
 */
export function mergeBlocksOf(i: {
  readonly primaryAccountId: string;
  readonly absorbedAccountId: string;
  readonly heldHolds: readonly MergeHeldHold[];
  readonly aliveSessions: readonly MergeSessionCandidate[];
  readonly pendingOrders: readonly MergePendingOrder[];
  readonly nowMs: number;
  readonly holdExtensionMs: number;
}): MergeBlock[] {
  const accountOrder = [i.primaryAccountId, i.absorbedAccountId];
  /** 한 사유의 블록: 계정 역할 순, 계정 안 ref_id 오름차순·겹침 없음, 상한까지 */
  const blocksOf = (reason: MergeBlockReason, refs: readonly { readonly accountId: string; readonly refId: string }[]): MergeBlock[] => {
    const out: MergeBlock[] = [];
    for (const accountId of accountOrder) {
      const ids = new Set(refs.filter((r) => r.accountId === accountId).map((r) => r.refId));
      for (const refId of [...ids].sort(byId)) out.push({ reason, accountId, refId });
    }
    return out.slice(0, MERGE_BLOCKS_PER_REASON_MAX);
  };
  const liveHolds = i.heldHolds.filter((h) => h.latestExpiresAtMs + i.holdExtensionMs > i.nowMs).map((h) => ({ accountId: h.accountId, refId: h.eventId }));
  const sessions = i.aliveSessions.map((s) => ({ accountId: s.accountId, refId: s.eventId }));
  const orders = i.pendingOrders.map((o) => ({ accountId: o.accountId, refId: o.orderId }));
  return [...blocksOf('SEAT_HOLD', liveHolds), ...blocksOf('PURCHASE_SESSION', sessions), ...blocksOf('PAYMENT_PENDING_ORDER', orders)];
}
