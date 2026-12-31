// 규칙 돌려 보기 저장소 Drizzle 판(ops 0146, ADR-0701). 바꾸는 일은 감사 기록과 한 트랜잭션에 쓴다.
import { and, asc, count, desc, eq, gte, isNotNull, lte, sql } from 'drizzle-orm';
import { IdempotencyStore, systemClock, type Database, type DbTransaction } from '@peaket/platform';
import { appendAuditIn } from '../../../audit/index.js';
import { InvalidListCursorError, type CaseAuditRecord, type IdempotentWrite } from '../../domain/ports.js';
import type { RuleThresholds, RuleTrialClusterRecord, RuleTrialCounts, RuleTrialFailure, RuleTrialRecord, RuleTrialVerdict } from '../../domain/rule-trial.js';
import { RuleTrialInProgressError, type RuleTrialStore } from '../../domain/rule-trial-ports.js';
import { fraudRuleTrial as trial, fraudRuleTrialCluster as row } from './schema.js';

type TrialRow = typeof trial.$inferSelect;
type ClusterRow = typeof row.$inferSelect;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RUNNING_INDEX = 'fraud_rule_trial_running_uq';
/** 여러 파드가 함께 봐도 계산은 전체에서 하나만 돌게 하는 자문 잠금 */
const CLAIM_LOCK = 'fraud-rule-trial-claim';

const constraintOf = (error: unknown): string | undefined => {
  const e = error as { constraint?: string; cause?: { constraint?: string } } | undefined;
  return e?.constraint ?? e?.cause?.constraint;
};

const trialOf = (r: TrialRow): RuleTrialRecord => ({
  trialId: r.id,
  eventId: r.eventId,
  snapshotVersion: r.snapshotVersion,
  ruleVersion: r.baseRuleVersion,
  baseThresholds: r.baseThresholds as RuleThresholds,
  changes: r.changedThresholds,
  reason: r.reason,
  status: r.status as RuleTrialRecord['status'],
  failureReason: r.failureReason as RuleTrialFailure | null,
  requestedBy: r.requestedBy,
  requestedAtMs: r.requestedAt.getTime(),
  finishedAtMs: r.finishedAt?.getTime() ?? null,
  counts: r.result as RuleTrialCounts | null,
  verdicts: { fraud: r.verdictFraud, normal: r.verdictNormal, unknown: r.verdictUnknown },
});

const clusterOf = (r: ClusterRow): RuleTrialClusterRecord => ({
  rowId: r.id,
  trialId: r.trialId,
  kind: r.kind as RuleTrialClusterRecord['kind'],
  position: r.position,
  members: r.members as RuleTrialClusterRecord['members'],
  signals: r.signals as RuleTrialClusterRecord['signals'],
  sharedAttributes: r.sharedAttributes,
  purchaseCount: r.purchaseCount,
  limitPerPerson: r.limitPerPerson,
  scoreBand: r.scoreBand as RuleTrialClusterRecord['scoreBand'],
  existingCaseId: r.existingCaseId,
  createdCaseId: r.createdCaseId,
  verdict: r.verdict as RuleTrialVerdict | null,
  verdictAtMs: r.verdictAt?.getTime() ?? null,
});

export class DrizzleRuleTrialStore implements RuleTrialStore {
  readonly #idem = new IdempotencyStore({ clock: systemClock });

  constructor(private readonly database: Database) {}

  async create(t: RuleTrialRecord, o: { audit: CaseAuditRecord; idem?: IdempotentWrite; result: unknown }): Promise<{ replayed: boolean; result?: unknown }> {
    const insert = async (tx: DbTransaction): Promise<void> => {
      await tx.insert(trial).values({
        id: t.trialId,
        eventId: t.eventId,
        snapshotVersion: t.snapshotVersion,
        baseRuleVersion: t.ruleVersion,
        baseThresholds: t.baseThresholds,
        changedThresholds: t.changes,
        reason: t.reason,
        status: 'RUNNING',
        requestedBy: t.requestedBy,
        requestedAt: new Date(t.requestedAtMs),
      });
      await appendAuditIn(tx, o.audit);
    };
    const { idem } = o;
    try {
      return await this.database.transaction(async (tx) => {
        if (!idem) {
          await insert(tx);
          return { replayed: false };
        }
        return this.#idem.run<{ replayed: boolean; result?: unknown }>(tx, idem, {
          execute: async () => {
            await insert(tx);
            return { resultRef: JSON.stringify(o.result), value: { replayed: false } };
          },
          replay: async (ref) => ({ replayed: true, result: JSON.parse(ref) }),
        });
      });
    } catch (error) {
      if (constraintOf(error) === RUNNING_INDEX) throw new RuleTrialInProgressError();
      throw error;
    }
  }

  async get(trialId: string): Promise<RuleTrialRecord | null> {
    if (!UUID.test(trialId)) return null;
    const [r] = await this.database.db.select().from(trial).where(eq(trial.id, trialId)).limit(1);
    return r ? trialOf(r) : null;
  }

  async list(q: { eventId: string; cursor?: string; limit: number }): Promise<{ items: RuleTrialRecord[]; nextCursor: string | null }> {
    if (q.cursor !== undefined && (await this.get(q.cursor))?.eventId !== q.eventId) throw new InvalidListCursorError();
    const rows = await this.database.db
      .select()
      .from(trial)
      .where(and(eq(trial.eventId, q.eventId), ...(q.cursor === undefined ? [] : [sql`(${trial.requestedAt}, ${trial.id}) < (select t.requested_at, t.id from fraud_rule_trial t where t.id = ${q.cursor}::uuid)`])))
      .orderBy(desc(trial.requestedAt), desc(trial.id))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    return { items: page.map(trialOf), nextCursor: rows.length > q.limit ? page.at(-1)!.id : null };
  }

  async countSince(accountId: string, sinceMs: number): Promise<number> {
    const [r] = await this.database.db.select({ n: count() }).from(trial).where(and(eq(trial.requestedBy, accountId), gte(trial.requestedAt, new Date(sinceMs))));
    return r?.n ?? 0;
  }

  async hasRunning(eventId: string): Promise<boolean> {
    const rows = await this.database.db.select({ id: trial.id }).from(trial).where(and(eq(trial.eventId, eventId), eq(trial.status, 'RUNNING'))).limit(1);
    return rows.length > 0;
  }

  claim(nowMs: number): Promise<RuleTrialRecord | null> {
    return this.database.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${CLAIM_LOCK}, 0))`);
      const busy = await tx.select({ id: trial.id }).from(trial).where(and(eq(trial.status, 'RUNNING'), isNotNull(trial.claimedAt))).limit(1);
      if (busy.length > 0) return null;
      const [next] = await tx.select({ id: trial.id }).from(trial).where(eq(trial.status, 'RUNNING')).orderBy(asc(trial.requestedAt), asc(trial.id)).limit(1);
      if (!next) return null;
      const [claimed] = await tx.update(trial).set({ claimedAt: new Date(nowMs) }).where(eq(trial.id, next.id)).returning();
      return claimed ? trialOf(claimed) : null;
    });
  }

  async claimedBefore(ms: number): Promise<RuleTrialRecord[]> {
    const rows = await this.database.db.select().from(trial).where(and(eq(trial.status, 'RUNNING'), lte(trial.claimedAt, new Date(ms))));
    return rows.map(trialOf);
  }

  async finish(trialId: string, r: Parameters<RuleTrialStore['finish']>[1], nowMs: number, audit: CaseAuditRecord): Promise<void> {
    await this.database.transaction(async (tx) => {
      const closed = await tx
        .update(trial)
        .set({ status: 'DONE', result: { ...r.counts }, finishedAt: new Date(nowMs) })
        .where(and(eq(trial.id, trialId), eq(trial.status, 'RUNNING')))
        .returning({ id: trial.id });
      // 오래 걸려 이미 실패로 닫은 시험이면 늦은 결과를 버린다
      if (closed.length === 0) return;
      if (r.rows.length > 0) {
        await tx.insert(row).values(
          r.rows.map((c) => ({
            id: c.rowId,
            trialId,
            kind: c.kind,
            position: c.position,
            members: c.members.map((m) => ({ accountId: m.accountId, ticketCount: m.ticketCount, signals: [...m.signals] })),
            signals: [...c.signals],
            sharedAttributes: [...c.sharedAttributes],
            purchaseCount: c.purchaseCount,
            limitPerPerson: c.limitPerPerson,
            scoreBand: c.scoreBand,
            existingCaseId: c.existingCaseId,
          })),
        );
      }
      await appendAuditIn(tx, audit);
    });
  }

  async fail(trialId: string, reason: RuleTrialFailure, nowMs: number, audit: CaseAuditRecord): Promise<void> {
    await this.database.transaction(async (tx) => {
      const closed = await tx
        .update(trial)
        .set({ status: 'FAILED', failureReason: reason, finishedAt: new Date(nowMs) })
        .where(and(eq(trial.id, trialId), eq(trial.status, 'RUNNING')))
        .returning({ id: trial.id });
      if (closed.length > 0) await appendAuditIn(tx, audit);
    });
  }

  async clusters(trialId: string): Promise<RuleTrialClusterRecord[]> {
    // 'ADDED'가 'DROPPED'보다 앞선다
    const rows = await this.database.db.select().from(row).where(eq(row.trialId, trialId)).orderBy(asc(row.kind), asc(row.position));
    return rows.map(clusterOf);
  }

  async getCluster(rowId: string): Promise<RuleTrialClusterRecord | null> {
    if (!UUID.test(rowId)) return null;
    const [r] = await this.database.db.select().from(row).where(eq(row.id, rowId)).limit(1);
    return r ? clusterOf(r) : null;
  }

  setVerdict(i: Parameters<RuleTrialStore['setVerdict']>[0]): Promise<RuleTrialClusterRecord | null> {
    if (!UUID.test(i.rowId)) return Promise.resolve(null);
    return this.database.transaction(async (tx) => {
      // 두 사람이 함께 고르면 뒤의 셈이 앞의 셈을 덮는다. 시험 행을 먼저 잠가 차례로 센다
      await tx.select({ id: trial.id }).from(trial).where(eq(trial.id, i.trialId)).for('update');
      const [saved] = await tx
        .update(row)
        .set({ verdict: i.verdict, verdictBy: i.actorId, verdictAt: new Date(i.nowMs) })
        .where(and(eq(row.id, i.rowId), eq(row.trialId, i.trialId)))
        .returning();
      if (!saved) return null;
      const counts = await tx.select({ verdict: row.verdict, n: count() }).from(row).where(and(eq(row.trialId, i.trialId), isNotNull(row.verdict))).groupBy(row.verdict);
      const of = (verdict: RuleTrialVerdict): number => counts.find((c) => c.verdict === verdict)?.n ?? 0;
      await tx.update(trial).set({ verdictFraud: of('FRAUD'), verdictNormal: of('NORMAL'), verdictUnknown: of('UNKNOWN') }).where(eq(trial.id, i.trialId));
      await appendAuditIn(tx, i.audit);
      return clusterOf(saved);
    });
  }
}
