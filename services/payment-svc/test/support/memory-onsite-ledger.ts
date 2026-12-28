// 매표소 단말기 결제 원장의 짝 가짜(포트 OnsitePaymentStore와 PaymentUnknownQueries, ADR-0648). 실제 저장소(DrizzleOnsitePayments·DrizzleConfirmJobs)와 같은 약속을 메모리로 지킨다.
// 같은 시나리오를 실제 DB로 도는 것은 test-int/onsite-payment.int.test.ts다. 입금 대기(가상계좌)는 매표소에 없어 부르면 던진다.
import type { Clock } from '@peaket/platform';
import type { MismatchCancelClaim } from '../../src/modules/payment/domain/mismatch-cancel.js';
import { type NewOnsitePayment, ONSITE_FIRST_QUERY_MS, type OnsitePaymentRecord } from '../../src/modules/payment/domain/onsite-payment.js';
import { onsitePaymentRefOf, type PgName } from '../../src/modules/payment/domain/payment-gateway.js';
import type { OnsitePaymentStore, PaymentMismatchCancels, PaymentUnknownQueries, RescheduleQueryOptions, ResolveUnknownResult } from '../../src/modules/payment/domain/ports.js';
import { type ResolvedFinish, unknownQueryClaimHoldMs, type UnknownQueryJob } from '../../src/modules/payment/domain/unknown-resolver.js';

interface Row {
  record: OnsitePaymentRecord;
  pg: PgName;
  nextQueryAtMs: number | null;
  queryAttempts: number;
  anomalyLogged: boolean;
  cancelSentAtMs: number | null;
  cardDeclinedAtMs?: number;
  finish?: ResolvedFinish;
}

const unused = (name: string) => async (): Promise<never> => {
  throw new Error(`매표소 결제가 쓰지 않는 길이다: ${name}`);
};

export class MemoryOnsiteLedger implements OnsitePaymentStore, PaymentUnknownQueries, PaymentMismatchCancels {
  readonly rows = new Map<string, Row>();
  /** 온라인 결제가 이미 있는 주문 ID */
  readonly online = new Set<string>();

  constructor(private readonly clock: Clock) {}

  row(orderId: string): Row {
    const row = this.rows.get(orderId);
    if (row === undefined) throw new Error('원장에 없다');
    return row;
  }

  async open(p: NewOnsitePayment): Promise<OnsitePaymentRecord | 'OTHER_STORE'> {
    if (this.online.has(p.orderId)) return 'OTHER_STORE';
    const known = this.rows.get(p.orderId);
    if (known) return known.record;
    const record: OnsitePaymentRecord = { paymentId: p.paymentId, orderId: p.orderId, eventId: p.eventId, amount: p.amount, paymentRef: onsitePaymentRefOf(p.orderId), status: 'UNKNOWN', wasApproved: false };
    this.rows.set(p.orderId, { record, pg: p.pg, nextQueryAtMs: p.nowMs + ONSITE_FIRST_QUERY_MS, queryAttempts: 0, anomalyLogged: false, cancelSentAtMs: null });
    return record;
  }

  async find(orderId: string): Promise<OnsitePaymentRecord | undefined> {
    return this.rows.get(orderId)?.record;
  }

  async queryNow(paymentId: string, nowMs: number): Promise<void> {
    const row = this.#byId(paymentId);
    if (row.record.status === 'UNKNOWN') row.nextQueryAtMs = nowMs;
  }

  async claimDueQueries(pg: PgName, limit: number): Promise<UnknownQueryJob[]> {
    const now = this.clock.now();
    return this.#due(pg)
      .slice(0, limit)
      .map((row) => {
        row.queryAttempts += 1;
        const claimedNextQueryAtMs = now + unknownQueryClaimHoldMs(row.queryAttempts, row.record.paymentRef);
        row.nextQueryAtMs = claimedNextQueryAtMs;
        const { paymentId, orderId, eventId, paymentRef, amount } = row.record;
        return { paymentId, orderId, eventId, orderKind: 'TICKET', attemptNo: 1, pg, paymentRef, amount, queryAttempts: row.queryAttempts, claimedNextQueryAtMs, anomalyLogged: row.anomalyLogged, ...(row.cancelSentAtMs === null ? {} : { mismatchCancelled: true as const }) };
      });
  }

  async hasDueQueries(pg: PgName): Promise<boolean> {
    return this.#due(pg).length > 0;
  }

  async rescheduleQuery(job: UnknownQueryJob, nextAtMs: number, o?: RescheduleQueryOptions): Promise<boolean> {
    const row = this.#byId(job.paymentId);
    if (row.record.status !== 'UNKNOWN' || row.nextQueryAtMs !== job.claimedNextQueryAtMs) return false;
    row.nextQueryAtMs = nextAtMs;
    if (o?.cardDeclinedAtMs !== undefined) row.cardDeclinedAtMs = o.cardDeclinedAtMs;
    return true;
  }

  async markAnomalyLogged(job: UnknownQueryJob): Promise<boolean> {
    const row = this.#byId(job.paymentId);
    if (row.anomalyLogged) return false;
    row.anomalyLogged = true;
    return true;
  }

  async resolve(job: UnknownQueryJob, finish: ResolvedFinish): Promise<ResolveUnknownResult> {
    const row = this.#byId(job.paymentId);
    if (row.record.status !== 'UNKNOWN' || (row.cancelSentAtMs !== null && finish.status !== 'CANCELED')) return 'STALE';
    row.finish = finish;
    row.nextQueryAtMs = null;
    row.record = { ...row.record, status: finish.status, wasApproved: finish.status === 'APPROVED' };
    return 'APPLIED';
  }

  async stopped(): Promise<boolean> {
    return false;
  }

  async claim(job: UnknownQueryJob): Promise<MismatchCancelClaim> {
    const row = this.#byId(job.paymentId);
    if (row.cancelSentAtMs !== null) return { kind: 'SKIPPED' };
    row.cancelSentAtMs = this.clock.now();
    return { kind: 'CLAIMED', atMs: row.cancelSentAtMs };
  }

  async release(job: UnknownQueryJob): Promise<void> {
    this.#byId(job.paymentId).cancelSentAtMs = null;
  }

  async markOverdueBatch(): Promise<string[]> {
    return [];
  }

  readonly markReversalOverdue = unused('markReversalOverdue');
  readonly finishReversalCheck = unused('finishReversalCheck');
  readonly reverseDeposit = unused('reverseDeposit');
  readonly closeReversedDeposit = unused('closeReversedDeposit');
  readonly finishLateDepositCheck = unused('finishLateDepositCheck');

  #due(pg: PgName): Row[] {
    const now = this.clock.now();
    return [...this.rows.values()].filter((r) => r.pg === pg && r.record.status === 'UNKNOWN' && r.nextQueryAtMs !== null && r.nextQueryAtMs <= now);
  }

  #byId(paymentId: string): Row {
    const row = [...this.rows.values()].find((r) => r.record.paymentId === paymentId);
    if (row === undefined) throw new Error('원장에 없다');
    return row;
  }
}
