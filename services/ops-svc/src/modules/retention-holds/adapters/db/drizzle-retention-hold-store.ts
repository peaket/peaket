// 보전 표시 원장 retention_hold(ops 0110, ADR-0586). 행과 감사 체인 기록을 한 트랜잭션에 쓴다.
import { type Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { appendAuditIn, type AuditRecord } from '../../../audit/index.js';
import type { RetentionHoldQuery, RetentionHoldStore } from '../../domain/ports.js';
import type { RetentionHoldRecord } from '../../domain/retention-hold.js';

interface Row {
  readonly id: string;
  readonly target_kind: string;
  readonly target_id: string;
  readonly reason: string;
  readonly document_ref: string;
  readonly note: string;
  readonly status: string;
  readonly created_by: string;
  readonly created_at: Date | string;
  readonly release_requested_by: string | null;
  readonly release_requested_at: Date | string | null;
  readonly release_note: string | null;
  readonly release_confirmed_by: string | null;
  readonly ended_at: Date | string | null;
  readonly updated_at: Date | string;
  readonly version: number;
  readonly request_hash: string;
}
const COLUMNS = sql`id::text as id, target_kind, target_id::text as target_id, reason, document_ref, note, status, created_by::text as created_by, created_at,
  release_requested_by::text as release_requested_by, release_requested_at, release_note, release_confirmed_by::text as release_confirmed_by, ended_at, updated_at, version, request_hash`;
const ms = (v: Date | string): number => new Date(v).getTime();
const msOrNull = (v: Date | string | null): number | null => (v === null ? null : ms(v));
const at = (v: number | null): string | null => (v === null ? null : new Date(v).toISOString());
const holdOf = (r: Row): RetentionHoldRecord => ({
  holdId: r.id,
  targetKind: r.target_kind as RetentionHoldRecord['targetKind'],
  targetId: r.target_id,
  reason: r.reason as RetentionHoldRecord['reason'],
  documentRef: r.document_ref,
  note: r.note,
  status: r.status as RetentionHoldRecord['status'],
  createdBy: r.created_by,
  createdAtMs: ms(r.created_at),
  releaseRequestedBy: r.release_requested_by,
  releaseRequestedAtMs: msOrNull(r.release_requested_at),
  releaseNote: r.release_note,
  releaseConfirmedBy: r.release_confirmed_by,
  endedAtMs: msOrNull(r.ended_at),
  updatedAtMs: ms(r.updated_at),
  version: r.version,
});

export class DrizzleRetentionHoldStore implements RetentionHoldStore {
  constructor(private readonly database: Database) {}

  insert(h: RetentionHoldRecord, idempotencyKey: string, requestHash: string, audit: AuditRecord): Promise<'inserted' | 'exists'> {
    return this.database.transaction(async (tx) => {
      // 같은 기록의 열린 표시, 같은 사람의 같은 키 둘 다 유일 색인이 막는다
      const r = await tx.execute(sql`
        insert into retention_hold (id, target_kind, target_id, reason, document_ref, note, status, created_by, created_at, updated_at, version, idempotency_key, request_hash)
        values (${h.holdId}::uuid, ${h.targetKind}, ${h.targetId}::uuid, ${h.reason}, ${h.documentRef}, ${h.note}, ${h.status}, ${h.createdBy}::uuid, ${at(h.createdAtMs)}::timestamptz,
          ${at(h.updatedAtMs)}::timestamptz, ${h.version}, ${idempotencyKey}::uuid, ${requestHash})
        on conflict do nothing returning id`);
      if (r.rows.length === 0) return 'exists';
      await appendAuditIn(tx, audit);
      return 'inserted';
    });
  }

  async findByIdempotency(createdBy: string, idempotencyKey: string): Promise<{ hold: RetentionHoldRecord; requestHash: string } | undefined> {
    const { rows } = (await this.database.db.execute(sql`select ${COLUMNS} from retention_hold where created_by = ${createdBy}::uuid and idempotency_key = ${idempotencyKey}::uuid`)) as unknown as { rows: Row[] };
    return rows[0] ? { hold: holdOf(rows[0]), requestHash: rows[0].request_hash } : undefined;
  }

  async find(holdId: string): Promise<RetentionHoldRecord | undefined> {
    const { rows } = (await this.database.db.execute(sql`select ${COLUMNS} from retention_hold where id = ${holdId}::uuid`)) as unknown as { rows: Row[] };
    return rows[0] ? holdOf(rows[0]) : undefined;
  }

  update(next: RetentionHoldRecord, expectedVersion: number, audit?: AuditRecord): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      const r = await tx.execute(sql`
        update retention_hold set status = ${next.status}, release_requested_by = ${next.releaseRequestedBy}::uuid, release_requested_at = ${at(next.releaseRequestedAtMs)}::timestamptz,
          release_note = ${next.releaseNote}, release_confirmed_by = ${next.releaseConfirmedBy}::uuid, ended_at = ${at(next.endedAtMs)}::timestamptz, updated_at = ${at(next.updatedAtMs)}::timestamptz, version = ${next.version}
        where id = ${next.holdId}::uuid and version = ${expectedVersion} returning id`);
      if (r.rows.length === 0) return false;
      if (audit) await appendAuditIn(tx, audit);
      return true;
    });
  }

  async list(q: RetentionHoldQuery): Promise<{ items: readonly RetentionHoldRecord[]; nextCursor: string | null }> {
    const { rows } = (await this.database.db.execute(sql`
      select ${COLUMNS} from retention_hold
      where status = any(${sql.param([...q.statuses])}::text[])
        and (${q.targetKind ?? null}::text is null or target_kind = ${q.targetKind ?? null})
        and (${q.targetId ?? null}::uuid is null or target_id = ${q.targetId ?? null}::uuid)
        and (${q.cursor ?? null}::uuid is null or id < ${q.cursor ?? null}::uuid)
      order by id desc limit ${q.limit + 1}`)) as unknown as { rows: Row[] };
    const items = rows.slice(0, q.limit).map(holdOf);
    return { items, nextCursor: rows.length > q.limit ? items.at(-1)!.holdId : null };
  }
}
