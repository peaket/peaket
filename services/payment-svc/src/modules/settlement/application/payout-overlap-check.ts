// 이미 겹친 지급 건을 찾는 대조(FIX-payout-cancel-race 계획 §2.6, ADR-0466 결정 6, settlement §11 settlement_payout_overlap, RB-19).
// 정산서가 보류·옛 판·이월로 빠졌거나 다른 묶음에 있는데 살아 있는 지급 건을 30분마다 찾아, 아직 예약이면 결제사에 취소를 부르고 사람에게 한 번 알린다.
// 본문에는 ID·상태만 싣는다(계좌번호·예금주명·결제사 원문 없음).
import type { Clock } from '@peaket/platform';
import { isLivePayout } from '../domain/payout-liveness.js';
import type { PayoutOverlap, PayoutWrite, PortonePlatformTransport, SettlementStore, TossPayoutTransport } from '../domain/ports.js';
import type { PayoutRecord, Pg, SettlementAlertRequestRecord, SettlementCaseRequestRecord } from '../domain/settlement.js';

export const PAYOUT_OVERLAP_ALERT = 'settlement_payout_overlap';
/** 찾는 기간: 만든 지 90일 [가정] 안의 지급 건 */
export const OVERLAP_WINDOW_MS = 90 * 24 * 60 * 60_000;
const OVERLAP_LIMIT = 200;

export const alertRequest = (kind: string, severity: 'SEV2' | 'SEV3', sourceId: string, eventKey: string, at: Date): SettlementAlertRequestRecord => ({ eventKey, kind, severity, sourceId, createdAt: at, requestedAt: null, refusedCount: 0, failedAt: null, lastRefusal: null });

/** 겹친 지급 하나의 CS 건과 SEV2. 사건 키가 하나라 되풀이해도 한 번만 남는다 */
export function overlapNotice(o: { eventKey: string; sourceId: string; pg: Pg; statementId: string; state: string; cancelled: boolean; at: Date }): { caseRequests: SettlementCaseRequestRecord[]; alertRequests: SettlementAlertRequestRecord[] } {
  const next = o.cancelled ? '새 판의 지급만 남았는지 확인한다(RB-19).' : '결제사에서 상태를 보고, 나가지 않았으면 그 건만 취소한다. 확인이 끝날 때까지 그 파트너의 지급을 승인하지 않는다(RB-19).';
  const detail = `정산서 ${o.statementId} · ${o.state} · ${o.cancelled ? '취소함' : '취소하지 못함'}. ${next}`;
  return {
    caseRequests: [{ eventKey: o.eventKey, kind: o.pg === 'TOSS' ? 'PAYOUT_ERROR' : 'PORTONE_LEDGER_MISMATCH', sourceId: o.sourceId, createdAt: o.at, requestedAt: null, detail }],
    alertRequests: [alertRequest(PAYOUT_OVERLAP_ALERT, 'SEV2', o.sourceId, o.eventKey, o.at)],
  };
}

export const payoutOverlapNotice = (o: { payoutId: string; payoutStatus: PayoutRecord['status']; pg: Pg; statementId: string; cancelled: boolean; at: Date }) =>
  overlapNotice({ eventKey: `payout-overlap:${o.payoutId}`, sourceId: o.payoutId, pg: o.pg, statementId: o.statementId, state: `지급 건 ${o.payoutStatus}`, cancelled: o.cancelled, at: o.at });

export interface PayoutOverlapDeps {
  readonly store: SettlementStore;
  readonly clock: Clock;
  readonly tossTransport?: TossPayoutTransport | undefined;
  readonly portone?: PortonePlatformTransport | undefined;
  readonly onCancelFailed: (o: { pg: Pg; error: unknown }) => void;
}

/** 겹친 지급 건마다: 예약이면 취소하고, 취소했든 못 했든 한 번 알린다 */
export async function checkPayoutOverlaps(d: PayoutOverlapDeps): Promise<{ found: number; cancelled: number }> {
  const since = new Date(d.clock.now() - OVERLAP_WINDOW_MS);
  const rows = await d.store.listPayoutOverlaps(since, OVERLAP_LIMIT);
  let cancelled = 0;
  for (const row of rows) {
    const done = await cancelScheduled(d, row);
    const at = new Date(d.clock.now());
    const notice = (ok: boolean) => payoutOverlapNotice({ payoutId: row.payout.payoutId, payoutStatus: row.payout.status, pg: row.pg, statementId: row.payout.statementId, cancelled: ok, at });
    const closing: PayoutWrite = { payoutUpdates: [{ payoutId: row.payout.payoutId, from: ['REQUESTED'], set: { status: 'CANCELED', updatedAt: at } }], ...notice(true) };
    if (done && (await d.store.writePayoutChanges(closing)).ok) {
      cancelled += 1;
      continue;
    }
    // 취소를 부른 사이 지급이 넘어갔으면(웹훅이 먼저 옮김) 덮지 않고 알리기만 한다
    await d.store.writePayoutChanges(notice(false));
  }
  return { found: rows.length, cancelled };
}

async function cancelScheduled(d: PayoutOverlapDeps, { payout, pg, pgStore }: PayoutOverlap): Promise<boolean> {
  if (payout.status !== 'REQUESTED' || payout.pgPayoutId === null) return false;
  try {
    if (pg === 'TOSS') {
      if (!d.tossTransport) return false;
      await d.tossTransport.cancelPayout(pgStore, payout.pgPayoutId);
      return true;
    }
    if (!d.portone) return false;
    // 포트원 정산건 ID는 정산서마다 하나다. 다른 묶음의 살아 있는 지급 건이 같은 정산건을 쓰면 취소가 그 지급을 죽인다
    const shared = (await d.store.listStatementPayouts(payout.statementId)).some((p) => p.payoutId !== payout.payoutId && isLivePayout(p));
    if (shared) return false;
    await d.portone.cancelManualTransfer(payout.pgPayoutId);
    return true;
  } catch (error) {
    d.onCancelFailed({ pg, error });
    return false;
  }
}
