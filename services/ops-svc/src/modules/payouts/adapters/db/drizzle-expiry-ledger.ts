// 지급 만료 시도 원장(ops DB payout_expiry_attempt, 0065). F-06-3 IR-02, ADR-0452.
// 정본: docs/data.md payout_expiry_attempt·'지급 만료 시도 원장'·§5(묶음마다 한 행, 잡은 시간의 조건부 갱신).
// 메서드마다 문장 하나라 payment 호출이나 발송 동안 행 잠금을 쥐지 않는다. 시각은 모두 부르는 쪽이 준 앱 시계 값이고 DB 시계를 쓰지 않는다.
import { and, asc, eq, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import type { Database } from '@peaket/platform';
import { EXPIRY_DELIVERY_CLAIM_MS, type ExpiryDeliveryFailure, type ExpiryUnknownReason } from '../../domain/payout-expiry.js';
import type { PayoutExpiryAttempt, PayoutExpiryBacklog, PayoutExpiryLedger } from '../../domain/ports.js';
import { payoutExpiryAttempt as t } from './schema.js';

const toAttempt = (r: typeof t.$inferSelect): PayoutExpiryAttempt => ({
  batchId: r.batchId,
  approvalId: r.approvalId,
  pg: r.pg,
  payoutDate: r.payoutDate,
  status: r.status,
  attempts: r.attempts,
  requestedAtMs: r.requestedAt.getTime(),
  lastAttemptAtMs: r.lastAttemptAt.getTime(),
  lastError: r.lastError,
  confirmedAtMs: r.confirmedAt?.getTime() ?? null,
  postponedPayoutDate: r.postponedPayoutDate,
  promoterIds: r.promoterIds,
  notifyRequired: r.notifyRequired,
  notifyClaimedUntilMs: r.notifyClaimedUntil?.getTime() ?? null,
  deliveredPromoterIds: r.deliveredPromoterIds,
  alertedAtMs: r.alertedAt?.getTime() ?? null,
  notifiedAtMs: r.notifiedAt?.getTime() ?? null,
});

const requested = eq(t.status, 'REQUESTED');
/** 만료를 확인했고 알림을 맡았는데 다 보내지 못한 행(domain isUndelivered와 같은 뜻) */
const undelivered = and(eq(t.status, 'CONFIRMED'), eq(t.notifyRequired, true), isNull(t.notifiedAt));

export class DrizzleExpiryLedger implements PayoutExpiryLedger {
  constructor(private readonly db: Database) {}

  async open(i: { batchId: string; approvalId: string | null; pg: 'TOSS' | 'PORTONE'; payoutDate: string }, nowMs: number): Promise<PayoutExpiryAttempt> {
    const now = new Date(nowMs);
    // SET의 오른쪽은 모두 바뀌기 전 행의 값이다. 겹친 두 파드는 이 행에서 줄을 서 시도 수가 하나씩 는다
    const rows = await this.db.db
      .insert(t)
      .values({ batchId: i.batchId, approvalId: i.approvalId, pg: i.pg, payoutDate: i.payoutDate, status: 'REQUESTED', attempts: 1, requestedAt: now, lastAttemptAt: now })
      .onConflictDoUpdate({
        target: t.batchId,
        set: {
          approvalId: sql`coalesce(excluded.approval_id, ${t.approvalId})`,
          status: sql`case when ${t.status} = 'REFUSED' then 'REQUESTED' else ${t.status} end`,
          attempts: sql`case ${t.status} when 'REQUESTED' then ${t.attempts} + 1 when 'REFUSED' then 1 else ${t.attempts} end`,
          requestedAt: sql`case when ${t.status} = 'REFUSED' then excluded.requested_at else ${t.requestedAt} end`,
          lastAttemptAt: sql`excluded.last_attempt_at`,
          lastError: sql`case when ${t.status} = 'REFUSED' then null else ${t.lastError} end`,
        },
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error(`만료 시도를 적지 못했다: ${i.batchId}`);
    return toAttempt(row);
  }

  async unknown(batchId: string, failure: ExpiryUnknownReason, _nowMs: number): Promise<void> {
    // 0행이면 그 사이 다른 파드가 확인하거나 닫은 것이라 그대로 둔다(refuse도 같다)
    await this.db.db.update(t).set({ lastError: failure }).where(and(eq(t.batchId, batchId), requested));
  }

  async refuse(batchId: string, _nowMs: number): Promise<void> {
    await this.db.db.update(t).set({ status: 'REFUSED' }).where(and(eq(t.batchId, batchId), requested));
  }

  async confirm(batchId: string, i: { postponedPayoutDate: string; promoterIds: readonly string[]; notifyRequired: boolean }, nowMs: number): Promise<void> {
    const rows = await this.db.db
      .update(t)
      .set({
        status: 'CONFIRMED',
        lastError: null,
        confirmedAt: sql`coalesce(${t.confirmedAt}, ${new Date(nowMs).toISOString()}::timestamptz)`,
        postponedPayoutDate: sql`coalesce(${t.postponedPayoutDate}, ${i.postponedPayoutDate}::date)`,
        promoterIds: sql`coalesce(${t.promoterIds}, ${JSON.stringify(i.promoterIds)}::jsonb)`,
        notifyRequired: sql`${t.notifyRequired} or ${i.notifyRequired}::boolean`,
      })
      .where(eq(t.batchId, batchId))
      .returning({ batchId: t.batchId });
    if (rows.length === 0) throw new Error(`확인할 만료 시도가 없다: ${batchId}`);
  }

  async listOpen(limit: number): Promise<readonly PayoutExpiryAttempt[]> {
    const rows = await this.db.db.select().from(t).where(or(requested, undelivered)).orderBy(asc(t.requestedAt), asc(t.batchId)).limit(limit);
    return rows.map(toAttempt);
  }

  async claimDelivery(batchId: string, nowMs: number): Promise<PayoutExpiryAttempt | undefined> {
    const rows = await this.db.db
      .update(t)
      .set({ notifyClaimedUntil: new Date(nowMs + EXPIRY_DELIVERY_CLAIM_MS) })
      .where(and(eq(t.batchId, batchId), undelivered, or(isNull(t.notifyClaimedUntil), lte(t.notifyClaimedUntil, new Date(nowMs)))))
      .returning();
    return rows[0] && toAttempt(rows[0]);
  }

  async recordDelivered(batchId: string, promoterId: string): Promise<void> {
    const one = sql`jsonb_build_array(${promoterId}::text)`;
    await this.db.db
      .update(t)
      .set({ deliveredPromoterIds: sql`case when ${t.deliveredPromoterIds} @> ${one} then ${t.deliveredPromoterIds} else ${t.deliveredPromoterIds} || ${one} end` })
      .where(eq(t.batchId, batchId));
  }

  async recordAlerted(batchId: string, nowMs: number): Promise<void> {
    await this.db.db
      .update(t)
      .set({ alertedAt: new Date(nowMs) })
      .where(and(eq(t.batchId, batchId), isNull(t.alertedAt)));
  }

  async recordDeliveryFailure(batchId: string, failure: ExpiryDeliveryFailure): Promise<void> {
    await this.db.db.update(t).set({ lastError: failure }).where(eq(t.batchId, batchId));
  }

  async finishDelivery(batchId: string, nowMs: number): Promise<boolean> {
    const rows = await this.db.db
      .update(t)
      .set({ notifiedAt: new Date(nowMs) })
      .where(and(eq(t.batchId, batchId), undelivered, isNotNull(t.alertedAt), sql`${t.deliveredPromoterIds} @> ${t.promoterIds}`))
      .returning({ batchId: t.batchId });
    return rows.length === 1;
  }

  async backlog(): Promise<PayoutExpiryBacklog> {
    const rows = await this.db.db
      .select({
        unconfirmed: sql<number>`(count(*) filter (where ${requested}))::int`,
        unconfirmedOldest: sql<Date | null>`min(${t.requestedAt}) filter (where ${requested})`.mapWith(t.requestedAt),
        undelivered: sql<number>`(count(*) filter (where ${undelivered}))::int`,
        undeliveredOldest: sql<Date | null>`min(${t.confirmedAt}) filter (where ${undelivered})`.mapWith(t.confirmedAt),
      })
      .from(t)
      .where(or(requested, undelivered));
    const r = rows[0];
    if (!r) throw new Error('만료 시도의 밀림을 읽지 못했다');
    return {
      unconfirmed: { count: r.unconfirmed, oldestAtMs: r.unconfirmedOldest?.getTime() ?? null },
      undelivered: { count: r.undelivered, oldestAtMs: r.undeliveredOldest?.getTime() ?? null },
    };
  }

  async listUnapproved(todayKst: string): Promise<readonly PayoutExpiryAttempt[]> {
    const rows = await this.db.db
      .select()
      .from(t)
      .where(
        and(
          eq(t.status, 'CONFIRMED'),
          eq(t.notifyRequired, true),
          sql`${t.postponedPayoutDate} is not null and ${t.postponedPayoutDate} >= ${todayKst}::date`,
        ),
      )
      .orderBy(asc(t.batchId));
    return rows.map(toAttempt);
  }
}
