// 지급 묶음의 만들기·승인·보내기·결과 반영이 함께 쓰는 규칙(살아 있는 지급 건, 묶음 상태, 지급 대상 지문, 판매 중지 회차).
import type { Clock } from '@peaket/platform';
import { payeeDigestOf, type PayeeDigestRow } from '../domain/payee-digest.js';
import type { SaleSuspensionSource, SettlementStore, StatementTransition } from '../domain/ports.js';
import { type HoldReason, type PayoutBatchRecord, payoutEvent, type PayoutRecord, SettlementProblem, type StatementRecord } from '../domain/settlement.js';
import { isBatchableTossSeller } from '../domain/toss-seller.js';
import { statementAudit } from './statement-transitions.js';


/** 아직 CONFIRMED인 정산서의 조각이 모두 답을 받았고 실패가 남았으면 그 실패한 조각들이다. 답을 기다리는 조각이 있으면 비어 있다 */
export const failedAfterAllAnswered = (s: StatementRecord, batchId: string, mine: readonly PayoutRecord[]): PayoutRecord[] =>
  s.status === 'CONFIRMED' && s.payoutBatchId === batchId && mine.every((p) => p.pgPayoutId !== null) ? mine.filter((p) => p.status === 'FAILED') : [];
export const sum = (rows: readonly { amount: number }[]): number => rows.reduce((s, r) => s + r.amount, 0);

/** 살아 있는 지급 건: 다른 지급 건이 대신한(재요청) 옛 건과 취소한 건을 뺀다 */
export const livePayouts = (rows: readonly PayoutRecord[]): PayoutRecord[] => {
  const replaced = new Set(rows.map((r) => r.retryOfPayoutId).filter((id): id is string => id !== null));
  return rows.filter((r) => !replaced.has(r.payoutId) && r.status !== 'CANCELED');
};

/** 아직 결제사에 접수되지 않은 지급 건 */
export const isUnsent = (p: PayoutRecord): boolean => p.pgPayoutId === null && p.status === 'REQUESTED';

/** 살아 있는 지급 건으로 다시 센 묶음 상태(모두 완료 COMPLETED, 실패가 있으면 PARTIAL_FAILED, 접수 전 건이 남으면 그대로) */
export const batchStatusOf = (current: PayoutBatchRecord['status'], live: readonly PayoutRecord[]): PayoutBatchRecord['status'] => {
  if (live.length > 0 && live.every((p) => p.status === 'COMPLETED')) return 'COMPLETED';
  if (live.some((p) => p.status === 'FAILED')) return 'PARTIAL_FAILED';
  if (live.some((p) => p.pgPayoutId === null && p.status === 'REQUESTED')) return current === 'APPROVED' ? 'APPROVED' : current;
  return current === 'APPROVED' || current === 'COMPLETED' || current === 'PARTIAL_FAILED' ? 'SUBMITTED' : current;
};

/** 조각 일부가 실패한 채 답이 모두 온 정산서(T20 CONFIRMED → FAILED, PAYOUT_FAILED 금액 = 실패한 조각의 합). 다시 보내는 것은 사람이 정한다 */
export function partlyFailedTransition(clock: Clock, s: StatementRecord, batchId: string, lost: readonly PayoutRecord[], now: Date): StatementTransition {
  const audit = statementAudit(clock, s.statementId, s.status, 'FAILED', 'payout-partly-failed', 'system', now);
  const failed: StatementRecord = { ...s, status: 'FAILED', updatedAt: now };
  return { statementId: s.statementId, from: ['CONFIRMED'], to: 'FAILED', expect: { payoutBatchId: batchId }, optional: true, updatedAt: now, audits: [audit], events: [payoutEvent(failed, 'PAYOUT_FAILED', sum(lost), now, audit.auditId)] };
}

/** 정산서별 지급 대상 지문(승인·실행 직전 재계산). 옛 묶음(payeeDigest 없음)은 건너뛴다. */
export async function payeeDigestFor(store: SettlementStore, statements: readonly { statementId: string; payoutAmount: number; promoterId: string }[]): Promise<string> {
  const accounts = new Map<string, { bankCode?: string | null; accountLast4?: string | null }>();
  for (const promoterId of new Set(statements.map((s) => s.promoterId))) accounts.set(promoterId, (await store.findPayoutAccount(promoterId)) ?? {});
  const rows: PayeeDigestRow[] = statements.map((s) => ({ statementId: s.statementId, payoutAmount: s.payoutAmount, promoterId: s.promoterId, bankCode: accounts.get(s.promoterId)?.bankCode, accountLast4: accounts.get(s.promoterId)?.accountLast4 }));
  return payeeDigestOf(rows);
}

export async function assertPayeeDigest(store: SettlementStore, b: PayoutBatchRecord, expected?: string): Promise<void> {
  if (b.payeeDigest && expected !== undefined && expected !== b.payeeDigest) throw new SettlementProblem('payout-batch-payee-mismatch', 409, '지급 대상이 바뀌었습니다');
  if (!b.payeeDigest) return;
  const statements = await store.listStatementsByBatch(b.batchId);
  if (statements.length === 0) return;
  const current = await payeeDigestFor(store, statements);
  if (current !== b.payeeDigest) throw new SettlementProblem('payout-batch-payee-mismatch', 409, '지급 대상이 바뀌었습니다');
}

/** 정산서가 속한 회차 중 판매 중지된 것. 회차가 없는 상품 정산서는 확인 대상이 아니다. */
export async function suspendedEventIds(saleSuspensions: SaleSuspensionSource, statements: readonly StatementRecord[]): Promise<ReadonlySet<string>> {
  const eventIds = [...new Set(statements.map((s) => s.eventId).filter((id): id is string => id !== null && id !== ''))];
  if (eventIds.length === 0) return new Set();
  return saleSuspensions.listSuspended(eventIds);
}

/** 확정 정산서 하나를 지금 지급 묶음에서 빼야 하는 보류 사유. 묶을 수 있으면 undefined. 잔액은 묶음 전체로 보므로 여기 없다 */
export async function payoutHoldReason(
  store: SettlementStore,
  s: StatementRecord,
  o: { readonly recalculationPending: boolean; readonly suspended: ReadonlySet<string>; readonly now: Date },
): Promise<HoldReason | undefined> {
  // 회차 취소·연기 다시 계산 대기(PENDING) 회차의 확정 정산서는 묶지 않고 HELD(RECALCULATION)로 둔다(ADR-0380 결정 4)
  if (o.recalculationPending) return 'RECALCULATION';
  if (s.eventId !== null && o.suspended.has(s.eventId)) return 'SALE_SUSPENDED';
  const kyc = await store.findKyc(s.promoterId);
  // 토스 정산서는 PEAKET 판매자 확인에 더해 그 상점 토스 셀러가 묶을 수 있는 상태여야 한다(셀러 없음도 보류). 포트원은 토스 셀러와 무관하다(ADR-0369 결정 4)
  const sellerOk = s.pg === 'PORTONE' || isBatchableTossSeller((await store.findTossSeller(s.promoterId, s.pgStore))?.status);
  if (!(kyc?.status === 'VERIFIED' && kyc.businessVerified && kyc.representativeVerified && sellerOk)) return 'KYC';
  const account = await store.findPayoutAccount(s.promoterId);
  // 결제사 수정 대기(agency_sync_pending)는 보류가 끝나도 지급하지 않는다(F-07-7 ADR-0370 결정 5)
  if (account && (account.holdUntil.getTime() > o.now.getTime() || account.agencySyncPending === true)) return 'ACCOUNT_CHANGE';
  if (account && !account.holderVerified) return 'ACCOUNT_MISMATCH';
  return undefined;
}
