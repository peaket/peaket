// 운영 결정 기록 저장소(ops 0062, docs/data.md §5 '결정 기록 목록'·동시 수정 줄).
// - 작성: 공용 멱등 기록(platform IdempotencyStore) → 행 넣기 → 감사 체인 덧붙임을 한 트랜잭션에.
// - 고치기: UPDATE … WHERE id AND version AND status = 'AWAITING_CHECK' 한 문장과 감사 덧붙임을 한 트랜잭션에. 0행이면 null.
// - 목록: (decided_at, id) 키셋, 회차를 주면 (event_id, decided_at DESC, id DESC) 색인, 아니면 (decided_at DESC, id DESC) 색인.
import { IdempotencyStore, systemClock, type Clock, type Database, type DbTransaction } from '@peaket/platform';
import { and, desc, eq, isNotNull, lt, ne, or, type SQL } from 'drizzle-orm';
import { appendAuditIn } from '../../../audit/index.js';
import type { CheckResult, DecisionKind, DecisionRecord, DecisionStage, DecisionTrigger, DecisionStatus, EvidenceStrength, PartnerResponse } from '../../domain/decision.js';
import type { DecisionAudit, DecisionIdempotency, DecisionListQuery, DecisionStore } from '../../domain/ports.js';
import { decisionRecord } from './schema.js';

type Row = typeof decisionRecord.$inferSelect;

const recordOf = (r: Row): DecisionRecord => ({
  decisionId: r.id,
  eventId: r.eventId,
  triggerRule: r.triggerRule,
  triggerStage: r.triggerStage as DecisionTrigger,
  ...(r.fraudRuleTrialId !== null ? { fraudRuleTrialId: r.fraudRuleTrialId } : {}),
  kind: r.kind as DecisionKind,
  summary: r.summary,
  decision: r.decision,
  evidenceStrength: r.evidenceStrength as EvidenceStrength,
  expectedEffect: { ...r.expectedEffect },
  ...(r.revertCondition !== null ? { revertCondition: r.revertCondition } : {}),
  ...(r.ref !== null ? { ref: r.ref } : {}),
  ...(r.partnerResponse !== null ? { partnerResponse: r.partnerResponse as PartnerResponse } : {}),
  ...(r.partnerNote !== null ? { partnerNote: r.partnerNote } : {}),
  ...(r.partnerRespondedAt !== null ? { partnerRespondedAtMs: r.partnerRespondedAt.getTime() } : {}),
  status: r.status as DecisionStatus,
  ...(r.checkResult !== null ? { checkResult: r.checkResult as CheckResult } : {}),
  decidedBy: r.decidedBy,
  decidedAtMs: r.decidedAt.getTime(),
  version: r.version,
});

export class DrizzleDecisionStore implements DecisionStore {
  readonly #idem: IdempotencyStore;

  constructor(
    private readonly database: Database,
    clock: Clock = systemClock,
  ) {
    this.#idem = new IdempotencyStore({ clock });
  }

  async create(record: DecisionRecord, idem: DecisionIdempotency, audit: DecisionAudit): Promise<DecisionRecord> {
    return this.database.transaction((tx) =>
      this.#idem.run<DecisionRecord>(tx, idem, {
        execute: async () => {
          await tx.insert(decisionRecord).values({
            id: record.decisionId,
            eventId: record.eventId,
            triggerRule: record.triggerRule,
            triggerStage: record.triggerStage,
            fraudRuleTrialId: record.fraudRuleTrialId ?? null,
            kind: record.kind,
            summary: record.summary,
            decision: record.decision,
            evidenceStrength: record.evidenceStrength,
            expectedEffect: { ...record.expectedEffect },
            revertCondition: record.revertCondition ?? null,
            ref: record.ref ?? null,
            partnerResponse: record.partnerResponse ?? null,
            partnerNote: record.partnerNote ?? null,
            status: record.status,
            checkResult: record.checkResult ?? null,
            decidedBy: record.decidedBy,
            decidedAt: new Date(record.decidedAtMs),
            version: record.version,
          });
          await appendAuditIn(tx, { recordType: audit.recordType, recordId: record.decisionId, payload: audit.payload, nowMs: audit.nowMs });
          return { resultRef: record.decisionId, value: record };
        },
        replay: async (resultRef) => {
          const found = await this.#getIn(tx, resultRef);
          if (!found) throw new Error('멱등 기록이 가리키는 결정 기록이 없다');
          return found;
        },
      }),
    );
  }

  async get(id: string): Promise<DecisionRecord | null> {
    const rows = await this.database.db.select().from(decisionRecord).where(eq(decisionRecord.id, id)).limit(1);
    return rows[0] ? recordOf(rows[0]) : null;
  }

  async update(next: DecisionRecord, expectedVersion: number, audit: DecisionAudit): Promise<DecisionRecord | null> {
    return this.database.transaction(async (tx) => {
      const rows = await tx
        .update(decisionRecord)
        .set({
          status: next.status,
          checkResult: next.checkResult ?? null,
          partnerResponse: next.partnerResponse ?? null,
          partnerRespondedAt: next.partnerRespondedAtMs === undefined ? null : new Date(next.partnerRespondedAtMs),
          version: next.version,
        })
        .where(and(eq(decisionRecord.id, next.decisionId), eq(decisionRecord.version, expectedVersion), eq(decisionRecord.status, 'AWAITING_CHECK')))
        .returning();
      const row = rows[0];
      if (!row) return null;
      await appendAuditIn(tx, { recordType: audit.recordType, recordId: next.decisionId, payload: audit.payload, nowMs: audit.nowMs });
      return recordOf(row);
    });
  }

  async list(q: DecisionListQuery): Promise<readonly DecisionRecord[]> {
    const conditions: SQL[] = [];
    if (q.eventId !== undefined) conditions.push(eq(decisionRecord.eventId, q.eventId));
    if (q.status !== undefined) conditions.push(eq(decisionRecord.status, q.status));
    if (q.checkResult !== undefined) conditions.push(eq(decisionRecord.checkResult, q.checkResult));
    if (q.after) {
      const at = new Date(q.after.decidedAtMs);
      const older = or(lt(decisionRecord.decidedAt, at), and(eq(decisionRecord.decidedAt, at), lt(decisionRecord.id, q.after.id)));
      if (older) conditions.push(older);
    }
    const rows = await this.database.db
      .select()
      .from(decisionRecord)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(decisionRecord.decidedAt), desc(decisionRecord.id))
      .limit(q.limit);
    return rows.map(recordOf);
  }

  async awaitingBefore(beforeMs: number, excludeEventId: string, limit: number): Promise<readonly DecisionRecord[]> {
    const rows = await this.database.db
      .select()
      .from(decisionRecord)
      .where(and(eq(decisionRecord.status, 'AWAITING_CHECK'), ne(decisionRecord.eventId, excludeEventId), lt(decisionRecord.decidedAt, new Date(beforeMs))))
      .orderBy(desc(decisionRecord.decidedAt), desc(decisionRecord.id))
      .limit(limit);
    return rows.map(recordOf);
  }

  async partnerVisible(eventId: string): Promise<readonly DecisionRecord[]> {
    const rows = await this.database.db
      .select()
      .from(decisionRecord)
      .where(and(eq(decisionRecord.eventId, eventId), eq(decisionRecord.kind, 'PARTNER_RECOMMENDATION'), isNotNull(decisionRecord.partnerNote), ne(decisionRecord.status, 'WITHDRAWN')))
      .orderBy(desc(decisionRecord.decidedAt), desc(decisionRecord.id));
    return rows.map(recordOf);
  }

  async latestPerRule(eventId: string, stage: DecisionStage): Promise<readonly DecisionRecord[]> {
    // 한 회차·단계의 결정은 몇 건이라 회차 색인으로 읽고 규칙마다 첫 줄(가장 늦은 것)만 남긴다
    const rows = await this.database.db
      .select()
      .from(decisionRecord)
      .where(and(eq(decisionRecord.eventId, eventId), eq(decisionRecord.triggerStage, stage), ne(decisionRecord.status, 'WITHDRAWN')))
      .orderBy(desc(decisionRecord.decidedAt), desc(decisionRecord.id));
    const latest = new Map<string, DecisionRecord>();
    for (const row of rows) if (!latest.has(row.triggerRule)) latest.set(row.triggerRule, recordOf(row));
    return [...latest.values()];
  }

  async #getIn(tx: DbTransaction, id: string): Promise<DecisionRecord | null> {
    const rows = await tx.select().from(decisionRecord).where(eq(decisionRecord.id, id)).limit(1);
    return rows[0] ? recordOf(rows[0]) : null;
  }
}
