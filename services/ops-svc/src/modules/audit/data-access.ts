// 관리 계정 개인정보 열람·내려받기 기록 `admin_data_access`(F-06-5, W8-audit2b).
// 정본: docs/data.md admin_data_access·audit_chain, docs/features/control-tower.md §7·C-T19,
// docs/security/data-classification.md '관리자 시스템 접속기록', docs/security/internal-management-plan.md §4.5.
// - 행 넣기와 감사 체인 기록을 같은 트랜잭션에 쓴다. 체인 payload는 행의 정규화 JSON SHA-256 하나뿐이고,
//   접속지·사유·대상 계정 원문은 체인에 복사하지 않는다(행에만 둔다).
// - 같은 id·같은 내용은 'duplicate'(체인에 더하지 않는다), 같은 id·다른 내용은 'conflict'(아무것도 쓰지 않는다).
// - `between`은 FR-064 매일 탐지·월 정기 점검이 읽는 면이다. occurred_at이 [fromMs, toMs)인 행을 occurred_at·id 순으로 준다.
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Database, DbTransaction } from '@peaket/platform';
import { appendAuditIn, type AuditChain, type AuditRecord } from './audit.js';

export const ADMIN_DATA_ACCESS_RECORD_TYPE = 'ADMIN_DATA_ACCESS_RECORDED';

export type AdminDataAccessAction = 'LIST' | 'DOWNLOAD' | 'VIEW_UNMASKED' | 'DATA_EXPORT';
export type AdminDataAccessTargetKind = 'ATTENDEE_LIST' | 'SHIPPING_LIST' | 'FAN_PROFILE' | 'DATA_REQUEST';

export interface AdminDataAccessRow {
  readonly id: string;
  readonly adminAccountId: string;
  readonly actorRole: string;
  readonly promoterId: string | null;
  readonly action: AdminDataAccessAction;
  readonly targetKind: AdminDataAccessTargetKind;
  readonly eventId: string | null;
  /** 명단 재현 조건(거른 조건) 또는 FAN_PROFILE이면 { targetAccountId, fields, orderId? }. 개인정보 원문은 넣지 않는다 */
  readonly filter: Record<string, unknown>;
  readonly occurredAtMs: number;
  readonly reason: string | null;
  readonly targetCount: number;
  readonly format: 'CSV' | 'XLSX' | 'PDF' | null;
  /** 접속지 정보(요청의 클라이언트 IP 원문). 이 값은 행에만 있고 체인에는 해시로만 들어간다 */
  readonly sourceIp: string;
  readonly sourceService: string;
  readonly recordedAtMs: number;
  /** occurred_at + 2년(UTC 달력). 2월 29일이면 3월 1일 */
  readonly retainUntilMs: number;
}

/** 접속기록 보존 끝: UTC 달력으로 2년 뒤 같은 월·일·시각(2월 29일 → 3월 1일). 730일이 아니다 */
export function accessLogRetainUntil(occurredAtMs: number): number {
  const d = new Date(occurredAtMs);
  return Date.UTC(d.getUTCFullYear() + 2, d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds());
}

const sortValue = (v: unknown): unknown => {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(sortValue);
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map((k) => [k, sortValue((v as Record<string, unknown>)[k])]));
  return v;
};

/** 행의 정규화 JSON. 키를 정렬하고 시각은 ISO 글자로 바꾼다. 체인 검증의 원본 대조와 같은 값을 만든다 */
export function canonicalAdminDataAccessRow(row: AdminDataAccessRow): string {
  return JSON.stringify(
    sortValue({
      id: row.id,
      adminAccountId: row.adminAccountId,
      actorRole: row.actorRole,
      promoterId: row.promoterId,
      action: row.action,
      targetKind: row.targetKind,
      eventId: row.eventId,
      filter: row.filter,
      occurredAt: new Date(row.occurredAtMs).toISOString(),
      reason: row.reason,
      targetCount: row.targetCount,
      format: row.format,
      sourceIp: row.sourceIp,
      sourceService: row.sourceService,
      recordedAt: new Date(row.recordedAtMs).toISOString(),
      retainUntil: new Date(row.retainUntilMs).toISOString(),
    }),
  );
}

/** 행의 정규화 JSON SHA-256(16진 64자). 체인 record_json payload의 `{ rowSha256 }` 값이다 */
export function adminDataAccessRowSha256(row: AdminDataAccessRow): string {
  return createHash('sha256').update(canonicalAdminDataAccessRow(row)).digest('hex');
}

export type AdminDataAccessRecordResult = 'recorded' | 'duplicate' | 'conflict';

export interface AdminDataAccessStore {
  /** 행 넣기와 appendAuditIn을 한 트랜잭션에. 같은 id·같은 내용이면 'duplicate', 같은 id·다른 내용이면 'conflict' */
  record(row: AdminDataAccessRow): Promise<AdminDataAccessRecordResult>;
  /** FR-064 매일 탐지·월 정기 점검이 읽는 면. occurred_at이 [fromMs, toMs)인 행, occurred_at·id 순 */
  between(fromMs: number, toMs: number): Promise<readonly AdminDataAccessRow[]>;
}

export interface AdminDataAccessRawRow {
  id: string;
  admin_account_id: string;
  actor_role: string;
  promoter_id: string | null;
  action: AdminDataAccessAction;
  target_kind: AdminDataAccessTargetKind;
  event_id: string | null;
  filter: unknown;
  occurred_at: Date | string;
  reason: string | null;
  target_count: number | string;
  format: 'CSV' | 'XLSX' | 'PDF' | null;
  source_ip: string;
  source_service: string;
  recorded_at: Date | string;
  retain_until: Date | string;
}
type RawRow = AdminDataAccessRawRow;

const filterOf = (v: unknown): Record<string, unknown> => (v === null || v === undefined ? {} : typeof v === 'string' ? (JSON.parse(v) as Record<string, unknown>) : (v as Record<string, unknown>));

/** DB 행을 값 객체로 푼다. 체크포인트 검증(sourceMatches)도 이 함수를 쓴다 */
export function adminDataAccessRowOfRaw(r: RawRow): AdminDataAccessRow {
  return {
    id: r.id,
    adminAccountId: r.admin_account_id,
    actorRole: r.actor_role,
    promoterId: r.promoter_id,
    action: r.action,
    targetKind: r.target_kind,
    eventId: r.event_id,
    filter: filterOf(r.filter),
    occurredAtMs: new Date(r.occurred_at).getTime(),
    reason: r.reason,
    targetCount: Number(r.target_count),
    format: r.format,
    sourceIp: r.source_ip,
    sourceService: r.source_service,
    recordedAtMs: new Date(r.recorded_at).getTime(),
    retainUntilMs: new Date(r.retain_until).getTime(),
  };
}

const SELECT_COLUMNS = sql`
  id::text as id, admin_account_id::text as admin_account_id, actor_role, promoter_id::text as promoter_id,
  action, target_kind, event_id::text as event_id, filter, occurred_at, reason, target_count, format,
  host(source_ip) as source_ip, source_service, recorded_at, retain_until`;

/** 시험·local용 메모리 저장소. 실제 접속기록은 DrizzleAdminDataAccessStore가 쓴다 */
export class MemoryAdminDataAccessStore implements AdminDataAccessStore {
  readonly rows: AdminDataAccessRow[] = [];

  constructor(private readonly chain: AuditChain) {}

  async record(row: AdminDataAccessRow): Promise<AdminDataAccessRecordResult> {
    const existing = this.rows.find((r) => r.id === row.id);
    if (existing) return adminDataAccessRowSha256(existing) === adminDataAccessRowSha256(row) ? 'duplicate' : 'conflict';
    this.rows.push(row);
    await this.chain.append(this.#auditOf(row));
    return 'recorded';
  }

  async between(fromMs: number, toMs: number): Promise<readonly AdminDataAccessRow[]> {
    return this.rows.filter((r) => r.occurredAtMs >= fromMs && r.occurredAtMs < toMs).sort((a, b) => (a.occurredAtMs - b.occurredAtMs) || (a.id < b.id ? -1 : 1));
  }

  #auditOf(row: AdminDataAccessRow): AuditRecord {
    return {
      recordType: ADMIN_DATA_ACCESS_RECORD_TYPE,
      recordId: row.id,
      payload: { rowSha256: adminDataAccessRowSha256(row) },
      nowMs: row.recordedAtMs,
    };
  }
}

/** PostgreSQL `admin_data_access`. 행과 체인 기록을 같은 트랜잭션에 쓴다 */
export class DrizzleAdminDataAccessStore implements AdminDataAccessStore {
  constructor(private readonly database: Database) {}

  async record(row: AdminDataAccessRow): Promise<AdminDataAccessRecordResult> {
    return this.database.transaction(async (tx) => {
      const inserted = await tx.execute(sql`
        insert into admin_data_access
          (id, admin_account_id, actor_role, promoter_id, action, target_kind, event_id, filter, occurred_at, reason, target_count, format, source_ip, source_service, recorded_at, retain_until)
        values
          (${row.id}::uuid, ${row.adminAccountId}::uuid, ${row.actorRole}, ${row.promoterId}::uuid, ${row.action}, ${row.targetKind}, ${row.eventId}::uuid,
           ${JSON.stringify(row.filter)}::jsonb, ${new Date(row.occurredAtMs)}::timestamptz, ${row.reason}, ${row.targetCount}, ${row.format}, ${row.sourceIp}::inet,
           ${row.sourceService}, ${new Date(row.recordedAtMs)}::timestamptz, ${new Date(row.retainUntilMs)}::timestamptz)
        on conflict (id) do nothing
        returning host(source_ip) as source_ip`);
      if (inserted.rows.length === 0) {
        const [existingRaw] = (await tx.execute(sql`select ${SELECT_COLUMNS} from admin_data_access where id = ${row.id}::uuid`)).rows as unknown as RawRow[];
        if (!existingRaw) return 'conflict';
        const existing = adminDataAccessRowOfRaw(existingRaw);
        return adminDataAccessRowSha256({ ...row, sourceIp: existing.sourceIp }) === adminDataAccessRowSha256(existing) ? 'duplicate' : 'conflict';
      }
      const saved = { ...row, sourceIp: String((inserted.rows[0] as { source_ip: string }).source_ip) };
      await this.#appendChain(tx, saved);
      return 'recorded';
    });
  }

  async between(fromMs: number, toMs: number): Promise<readonly AdminDataAccessRow[]> {
    const rows = (await this.database.db.execute(sql`
      select ${SELECT_COLUMNS} from admin_data_access
      where occurred_at >= ${new Date(fromMs)}::timestamptz and occurred_at < ${new Date(toMs)}::timestamptz
      order by occurred_at asc, id asc`)).rows as unknown as RawRow[];
    return rows.map(adminDataAccessRowOfRaw);
  }

  async #appendChain(tx: DbTransaction, row: AdminDataAccessRow): Promise<void> {
    await appendAuditIn(tx, {
      recordType: ADMIN_DATA_ACCESS_RECORD_TYPE,
      recordId: row.id,
      payload: { rowSha256: adminDataAccessRowSha256(row) },
      nowMs: row.recordedAtMs,
    });
  }
}
