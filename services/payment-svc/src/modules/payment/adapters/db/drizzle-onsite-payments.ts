// 매표소 단말기 결제의 원장 쓰기(상점 ONSITE, ADR-0648, docs/features/payment.md §2.1 '매표소 단말기'). 온라인 승인 명령(drizzle-payment-store.ts)과 같은 표에 적는다.
// 결과 반영·취소·대사는 온라인과 같은 저장소(drizzle-confirm-jobs.ts)가 한다.
import type { Database } from '@peaket/platform';
import { and, eq, sql } from 'drizzle-orm';
import type { PaymentLedgerStatus } from '../../domain/confirm-command.js';
import { type NewOnsitePayment, ONSITE_FIRST_QUERY_MS, ONSITE_STORE, type OnsitePaymentRecord } from '../../domain/onsite-payment.js';
import { confirmIdemKey, onsitePaymentRefOf } from '../../domain/payment-gateway.js';
import type { CallBudget, OnsitePaymentStore } from '../../domain/ports.js';
import { armStatementLimit } from './drizzle-payment-store.js';
import { payment, paymentEvent } from './schema.js';

/** 문장 시간 한도 상한 400ms [가정](온라인 승인 명령과 같다) */
const STATEMENT_TIMEOUT_MS = 400;
/** 겹친 시작은 0행을 받은 뒤 다음 문장에서 앞 쪽이 커밋한 행을 읽는다. 데이터베이스 기본값에 맡기지 않는다 */
const TRANSACTION = { isolationLevel: 'read committed' } as const;

const RECORD_COLUMNS = {
  paymentId: payment.id,
  orderId: payment.orderId,
  eventId: payment.eventId,
  amount: payment.amount,
  paymentRef: payment.pgPaymentRef,
  pgStore: payment.pgStore,
  status: payment.status,
  approvedAt: payment.approvedAt,
};
type RecordRow = Pick<typeof payment.$inferSelect, 'orderId' | 'eventId' | 'amount' | 'pgStore' | 'status' | 'approvedAt'> & { paymentId: string; paymentRef: string };

const recordOf = (r: RecordRow): OnsitePaymentRecord => ({
  paymentId: r.paymentId,
  orderId: r.orderId,
  eventId: r.eventId,
  amount: r.amount,
  paymentRef: r.paymentRef,
  status: r.status as PaymentLedgerStatus,
  wasApproved: r.approvedAt !== null,
});

export class DrizzleOnsitePayments implements OnsitePaymentStore {
  /** @param database 일반 풀. 매표소는 핫패스가 아니라 온라인 승인 명령의 연결을 나눠 쓰지 않는다 */
  constructor(private readonly database: Database) {}

  async open(p: NewOnsitePayment, budget?: CallBudget): Promise<OnsitePaymentRecord | 'OTHER_STORE'> {
    const now = new Date(p.nowMs);
    const paymentRef = onsitePaymentRefOf(p.orderId);
    const startedAt = performance.now();
    return this.database.transaction(async (tx) => {
      await armStatementLimit(tx, STATEMENT_TIMEOUT_MS, budget, startedAt);
      const inserted = await tx
        .insert(payment)
        .values({
          id: p.paymentId,
          orderId: p.orderId,
          eventId: p.eventId,
          orderKind: 'TICKET',
          attemptId: p.attemptId,
          attemptNo: 1,
          pg: p.pg,
          pgStore: ONSITE_STORE,
          pgPaymentRef: paymentRef,
          amount: p.amount,
          status: 'UNKNOWN',
          idempotencyKey: confirmIdemKey(p.orderId),
          authenticatedAt: now,
          createdAt: now,
          statusChangedAt: now,
          nextQueryAt: new Date(p.nowMs + ONSITE_FIRST_QUERY_MS),
        })
        .onConflictDoNothing({ target: payment.orderId })
        .returning({ id: payment.id });
      if (inserted.length > 0) {
        await tx.insert(paymentEvent).values({ paymentId: p.paymentId, seq: 1, eventKey: p.eventKey, type: 'ACCEPTED', exported: false, occurredAt: now });
        return { paymentId: p.paymentId, orderId: p.orderId, eventId: p.eventId, amount: p.amount, paymentRef, status: 'UNKNOWN', wasApproved: false };
      }
      const [row] = await tx.select(RECORD_COLUMNS).from(payment).where(eq(payment.orderId, p.orderId));
      if (!row) throw new Error('유일 제약에 걸린 결제 행을 읽지 못했다');
      return row.pgStore === ONSITE_STORE ? recordOf(row) : 'OTHER_STORE';
    }, TRANSACTION);
  }

  async find(orderId: string, budget?: CallBudget): Promise<OnsitePaymentRecord | undefined> {
    const startedAt = performance.now();
    const [row] = await this.database.transaction(async (tx) => {
      await armStatementLimit(tx, STATEMENT_TIMEOUT_MS, budget, startedAt);
      return tx.select(RECORD_COLUMNS).from(payment).where(and(eq(payment.orderId, orderId), eq(payment.pgStore, ONSITE_STORE)));
    });
    return row && recordOf(row);
  }

  async queryNow(paymentId: string, nowMs: number, budget?: CallBudget): Promise<void> {
    const startedAt = performance.now();
    await this.database.transaction(async (tx) => {
      await armStatementLimit(tx, STATEMENT_TIMEOUT_MS, budget, startedAt);
      await tx.execute(sql`update payment set next_query_at = ${new Date(nowMs)}::timestamptz where id = ${paymentId}::uuid and status = 'UNKNOWN'`);
    }, TRANSACTION);
  }
}
