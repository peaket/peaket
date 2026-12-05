// PostgreSQL 결정 저장소(F-04-21, 계획 §3.5·§3.7).
// - create는 업무 쓰기와 같은 트랜잭션의 첫 쓰기로 플랫폼 IdempotencyStore.run을 부른다(idempotency_record, 24시간).
//   같은 키·같은 지문은 처음 기록을 재생하고, 다른 지문은 422, 첫 요청이 처리 중이면 409다.
// - update는 where id = ? and version = ?로 낙관적 잠금을 지킨다.
// - 목록은 (event_id, decided_at desc, id desc) keyset, awaitingForEvent는 (event_id, status, decided_at) 색인을 쓴다.
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
// 형만 가져온다. 플랫폼(텔레메트리·Kafka까지 re-export)은 첫 create에서 동적으로 읽어,
// 모듈 index를 읽는 단위 시험의 beforeAll(10초)이 무거운 import에 걸리지 않게 한다.
import type { Clock, Database, DbTransaction, IdempotencyStore } from '@peaket/platform';
import {
  createDecision,
  decisionProblem,
  decodeDecisionCursor,
  encodeDecisionCursor,
  type CheckResult,
  type DecisionKind,
  type DecisionRecord,
  type DecisionStage,
  type DecisionStatus,
  type EvidenceStrength,
  type NewDecision,
  type PartnerResponse,
} from '../../domain/decision.js';
import type { DecisionIdempotency, DecisionListFilter, DecisionStore } from '../../domain/ports.js';
import type { DecisionRecordRow } from './schema.js';

const msOf = (value: Date | string): number => (value instanceof Date ? value.getTime() : new Date(value).getTime());

function expectedEffectOf(value: DecisionRecordRow['expected_effect']): { metric: string; target: string; checkAfterEvents: number } {
  const parsed = typeof value === 'string' ? (JSON.parse(value) as { metric: string; target: string; checkAfterEvents: number }) : value;
  return { metric: parsed.metric, target: parsed.target, checkAfterEvents: Number(parsed.checkAfterEvents) };
}

function recordOf(row: DecisionRecordRow): DecisionRecord {
  return {
    decisionId: row.id,
    eventId: row.event_id,
    triggerRule: row.trigger_rule,
    triggerStage: row.trigger_stage as DecisionStage,
    kind: row.kind as DecisionKind,
    summary: row.summary,
    decision: row.decision,
    evidenceStrength: row.evidence_strength as EvidenceStrength,
    expectedEffect: expectedEffectOf(row.expected_effect),
    revertCondition: row.revert_condition,
    ...(row.ref !== null ? { ref: row.ref } : {}),
    partnerResponse: row.partner_response as PartnerResponse,
    status: row.status as DecisionStatus,
    ...(row.check_result !== null ? { checkResult: row.check_result as CheckResult } : {}),
    decidedBy: row.decided_by,
    decidedAtMs: msOf(row.decided_at),
    version: Number(row.version),
  };
}

const columns = sql`id::text as id, event_id::text as event_id, trigger_rule, trigger_stage, kind, summary, decision,
  evidence_strength, expected_effect, revert_condition, ref, partner_response, status, check_result,
  decided_by::text as decided_by, decided_at, version`;

export class DrizzleDecisionStoreImpl implements DecisionStore {
  private idempotencyStore?: Promise<IdempotencyStore>;

  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {}

  /** 첫 create에서만 플랫폼 멱등 기록기를 읽는다(모듈 index import를 가볍게 둔다) */
  private idempotency(): Promise<IdempotencyStore> {
    this.idempotencyStore ??= import('@peaket/platform').then(({ IdempotencyStore }) => new IdempotencyStore({ clock: this.clock }));
    return this.idempotencyStore;
  }

  async list(filter: DecisionListFilter): Promise<{ items: readonly DecisionRecord[]; nextCursor: string | null }> {
    const limit = Math.min(100, Math.max(1, Math.trunc(filter.limit)));
    const conditions: SQL[] = [];
    if (filter.eventId !== undefined) conditions.push(sql`event_id = ${filter.eventId}::uuid`);
    if (filter.status !== undefined) conditions.push(sql`status = ${filter.status}`);
    if (filter.checkResult !== undefined) conditions.push(sql`check_result = ${filter.checkResult}`);
    if (filter.cursor !== undefined) {
      const cursor = decodeDecisionCursor(filter.cursor);
      conditions.push(
        sql`(decided_at, id) < (${new Date(cursor.decidedAtMs)}::timestamptz, ${cursor.decisionId}::uuid)`,
      );
    }
    const where = conditions.length === 0 ? sql`` : sql`where ${sql.join(conditions, sql` and `)}`;
    const rows = (
      await this.database.db.execute(
        sql`select ${columns} from decision_record ${where} order by decided_at desc, id desc limit ${limit + 1}`,
      )
    ).rows as unknown as DecisionRecordRow[];
    const items = rows.slice(0, limit).map(recordOf);
    const last = items[items.length - 1];
    const nextCursor = rows.length > limit && last ? encodeDecisionCursor(last.decidedAtMs, last.decisionId) : null;
    return { items, nextCursor };
  }

  async get(decisionId: string): Promise<DecisionRecord | null> {
    const row = (await this.database.db.execute(sql`select ${columns} from decision_record where id = ${decisionId}::uuid`))
      .rows[0] as unknown as DecisionRecordRow | undefined;
    return row ? recordOf(row) : null;
  }

  async findIdempotent(idem: DecisionIdempotency): Promise<DecisionRecord | null> {
    const row = (
      await this.database.db.execute(sql`
        select request_hash, result_ref from idempotency_record
        where account_ref = ${idem.accountRef} and operation = ${idem.operation} and idempotency_key = ${idem.key}::uuid`)
    ).rows[0] as { request_hash: Buffer; result_ref: string | null } | undefined;
    if (!row) return null;
    if (!sameHash(row.request_hash, idem.requestHash)) throw decisionProblem('idempotency-key-reused');
    if (row.result_ref === null) throw decisionProblem('idempotency-request-in-progress', 1);
    const found = await this.get(row.result_ref);
    if (!found) throw decisionProblem('idempotency-request-in-progress', 1);
    return found;
  }

  async create(input: NewDecision, idem: DecisionIdempotency): Promise<DecisionRecord> {
    const idempotency = await this.idempotency();
    return this.database.transaction(async (tx) =>
      idempotency.run(tx, idem, {
        execute: async () => {
          const record = createDecision(input, { id: randomUUID(), actorId: idem.accountRef, nowMs: this.clock.now() });
          await insertRecord(tx, record);
          return { resultRef: record.decisionId, value: record };
        },
        replay: async (resultRef) => {
          const row = (await tx.execute(sql`select ${columns} from decision_record where id = ${resultRef}::uuid`)).rows[0] as unknown as
            | DecisionRecordRow
            | undefined;
          if (!row) throw decisionProblem('idempotency-request-in-progress', 1);
          return recordOf(row);
        },
      }),
    );
  }

  async update(next: DecisionRecord, expectedVersion: number): Promise<DecisionRecord | null> {
    const row = (
      await this.database.db.execute(sql`
        update decision_record set
          trigger_rule = ${next.triggerRule},
          trigger_stage = ${next.triggerStage},
          kind = ${next.kind},
          summary = ${next.summary},
          decision = ${next.decision},
          evidence_strength = ${next.evidenceStrength},
          expected_effect = ${JSON.stringify(next.expectedEffect)}::jsonb,
          revert_condition = ${next.revertCondition},
          ref = ${next.ref ?? null},
          partner_response = ${next.partnerResponse},
          status = ${next.status},
          check_result = ${next.checkResult ?? null},
          version = ${next.version}
        where id = ${next.decisionId}::uuid and version = ${expectedVersion}
        returning ${columns}`)
    ).rows[0] as unknown as DecisionRecordRow | undefined;
    return row ? recordOf(row) : null;
  }

  async awaitingForEvent(eventId: string): Promise<readonly DecisionRecord[]> {
    const rows = (
      await this.database.db.execute(sql`
        select ${columns} from decision_record
        where event_id = ${eventId}::uuid and status = 'AWAITING_CHECK'
        order by decided_at asc, id asc`)
    ).rows as unknown as DecisionRecordRow[];
    return rows.map(recordOf);
  }

  async decisionIdFor(i: { eventId: string; triggerStage: DecisionStage; triggerRule: string }): Promise<string | null> {
    const row = (
      await this.database.db.execute(sql`
        select id::text as id from decision_record
        where event_id = ${i.eventId}::uuid and trigger_stage = ${i.triggerStage} and trigger_rule = ${i.triggerRule}
        order by decided_at desc, id desc limit 1`)
    ).rows[0] as { id: string } | undefined;
    return row?.id ?? null;
  }
}

function sameHash(stored: Uint8Array, request: Uint8Array): boolean {
  const a = Buffer.from(stored);
  const b = Buffer.from(request);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function insertRecord(tx: DbTransaction, record: DecisionRecord): Promise<void> {
  await tx.execute(sql`
    insert into decision_record
      (id, event_id, trigger_rule, trigger_stage, kind, summary, decision, evidence_strength, expected_effect,
       revert_condition, ref, partner_response, status, check_result, decided_by, decided_at, version)
    values
      (${record.decisionId}::uuid, ${record.eventId}::uuid, ${record.triggerRule}, ${record.triggerStage}, ${record.kind},
       ${record.summary}, ${record.decision}, ${record.evidenceStrength}, ${JSON.stringify(record.expectedEffect)}::jsonb,
       ${record.revertCondition}, ${record.ref ?? null}, ${record.partnerResponse}, ${record.status},
       ${record.checkResult ?? null}, ${record.decidedBy}::uuid, ${new Date(record.decidedAtMs)}::timestamptz, ${record.version})`);
}
