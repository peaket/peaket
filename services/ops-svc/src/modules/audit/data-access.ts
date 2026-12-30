// 관리 계정 개인정보 열람·내려받기 기록 `admin_data_access`(F-06-5, W8-audit2b).
// 정본: docs/data.md admin_data_access·audit_chain, docs/features/control-tower.md §7·C-T19,
// docs/security/data-classification.md '관리자 시스템 접속기록', docs/security/internal-management-plan.md §4.5.
// - 행 넣기와 감사 체인 기록을 같은 트랜잭션에 쓴다. 체인 payload는 행의 정규화 JSON SHA-256 하나뿐이고,
//   접속지·사유·대상 계정 원문은 체인에 복사하지 않는다(행에만 둔다).
// - 같은 id·같은 내용은 'duplicate'(체인에 더하지 않는다), 같은 id·다른 내용은 'conflict'(아무것도 쓰지 않는다).
// - `between`은 FR-064 매일 탐지·월 정기 점검이 읽는 면이다. occurred_at이 [fromMs, toMs)인 행을 occurred_at·id 순으로 준다.
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { DataAccessed } from '@peaket/contracts/asyncapi';
import { sql } from 'drizzle-orm';
import type { Database, DbTransaction } from '@peaket/platform';
import { appendAuditIn, type AuditChain, type AuditRecord } from './audit.js';

export const ADMIN_DATA_ACCESS_RECORD_TYPE = 'ADMIN_DATA_ACCESS_RECORDED';

export type AdminDataAccessAction = 'LIST' | 'DOWNLOAD' | 'VIEW_UNMASKED' | 'DATA_EXPORT';
export type AdminDataAccessTargetKind = 'ATTENDEE_LIST' | 'SHIPPING_LIST' | 'FAN_PROFILE' | 'DATA_REQUEST' | 'FRAUD_CASE' | 'RETENTION_HOLD' | 'AUDIT_RECORDS' | 'INVITATION_LIST';

export interface AdminDataAccessRow {
  readonly id: string;
  readonly adminAccountId: string;
  readonly actorRole: string;
  readonly promoterId: string | null;
  readonly action: AdminDataAccessAction;
  readonly targetKind: AdminDataAccessTargetKind;
  readonly eventId: string | null;
  /**
   * 명단 재현 조건(거른 조건), FAN_PROFILE이면 { targetAccountId, fields, orderId? }, 굿즈 배송지 보기면 { orderId },
   * FRAUD_CASE면 { work, 대상 ID들, denied? }.
   * 개인정보 원문은 넣지 않는다
   */
  readonly filter: Record<string, unknown>;
  readonly occurredAtMs: number;
  readonly reason: string | null;
  readonly targetCount: number;
  readonly format: 'CSV' | 'XLSX' | 'PDF' | 'JSON' | null;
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

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/**
 * 사건 `audit.data-accessed`를 `admin_data_access` 행으로 푼다(F-06-5·W8-audit2b, ADR-0278·ADR-0531).
 * filter는 그때 본 것을 다시 찾는 조건이다(`filterOfEvent`). `retain_until`은 접근한 때 + 2년(UTC 달력)이다.
 * @throws RangeError 계약이나 종류별 모양 규칙에 맞지 않으면. 오류 글에는 IP·계정 ID 같은 값을 싣지 않는다.
 */
export function adminDataAccessRowOf(e: DataAccessed, nowMs: number): AdminDataAccessRow {
  if (!DataAccessed.safeParse(e).success) throw new RangeError('접속기록 사건이 계약 모양이 아니다');
  if (!nonEmpty(e.actorRole) || !nonEmpty(e.sourceService)) throw new RangeError('접속기록 사건의 행위자 칸이 비었다');
  if (typeof e.sourceIp !== 'string' || isIP(e.sourceIp) === 0) throw new RangeError('접속기록 사건의 접속지가 IP 모양이 아니다');
  if (!Number.isInteger(e.targetCount) || e.targetCount < 0) throw new RangeError('접속기록 사건의 건수가 0 이상의 정수가 아니다');
  if (!nonEmpty(e.promoterId)) throw new RangeError('접속기록 사건의 파트너 칸이 비었다');
  const occurredAtMs = Date.parse(e.occurredAt);
  if (!Number.isFinite(occurredAtMs)) throw new RangeError('접속기록 사건의 접근 시각을 읽지 못했다');
  if (!Number.isFinite(nowMs)) throw new RangeError('접속기록을 쓰는 시각을 읽지 못했다');
  assertDownloadFields(e);

  return {
    id: e.eventKey,
    adminAccountId: e.actorAccountId,
    actorRole: e.actorRole,
    promoterId: e.promoterId,
    action: e.action,
    targetKind: e.targetKind,
    eventId: e.eventId ?? null,
    filter: filterOfEvent(e),
    occurredAtMs,
    reason: e.reason ?? null,
    targetCount: e.targetCount,
    format: e.format ?? null,
    sourceIp: e.sourceIp,
    sourceService: e.sourceService,
    recordedAtMs: nowMs,
    retainUntilMs: accessLogRetainUntil(occurredAtMs),
  };
}

/** 사유와 형식은 내려받기에만, 그리고 반드시 있다 */
function assertDownloadFields(e: DataAccessed): void {
  if (e.action !== 'DOWNLOAD') {
    if (e.reason !== undefined || e.format !== undefined) throw new RangeError('접속기록 사건의 보기 모양에 내려받기 칸이 있다');
    return;
  }
  if (!nonEmpty(e.reason)) throw new RangeError('접속기록 사건의 내려받기 사유가 없다');
  if (e.format === undefined) throw new RangeError('접속기록 사건의 내려받기 형식이 없다');
}

/** 그때 본 것을 다시 찾는 조건. 대상 종류와 행동의 짝이 맞지 않거나 다른 종류의 칸이 섞이면 던진다 */
function filterOfEvent(e: DataAccessed): Record<string, unknown> {
  if (e.targetKind === 'INVITATION_LIST') return invitationFilterOf(e);
  return e.targetKind === 'ATTENDEE_LIST' ? attendeeFilterOf(e) : shippingFilterOf(e);
}

function attendeeFilterOf(e: DataAccessed): Record<string, unknown> {
  if (!nonEmpty(e.eventId)) throw new RangeError('접속기록 사건의 파트너·회차 칸이 비었다');
  if ([e.orderId, e.itemStatuses, e.productId, e.orderedFrom, e.orderedTo].some((v) => v !== undefined)) throw new RangeError('접속기록 사건의 회차 명단에 배송지 칸이 있다');
  if (e.action === 'LIST') {
    if (e.pageLimit === undefined || !Number.isInteger(e.pageLimit) || e.pageLimit < 1) throw new RangeError('접속기록 사건의 보기 limit이 없다');
    if (e.cursor !== undefined && !nonEmpty(e.cursor)) throw new RangeError('접속기록 사건의 커서가 비었다');
    return { limit: e.pageLimit, ...(e.cursor !== undefined ? { cursor: e.cursor } : {}) };
  }
  if (e.action !== 'DOWNLOAD') throw new RangeError('접속기록 사건의 예매자 명단에 맞지 않는 행동이다');
  if (e.pageLimit !== undefined || e.cursor !== undefined) throw new RangeError('접속기록 사건의 내려받기 모양에 보기 칸이 있다');
  return {};
}

/** 초대권 목록은 한 회차를 나누지 않고 보기만 한다(ADR-0712) */
function invitationFilterOf(e: DataAccessed): Record<string, unknown> {
  if (e.action !== 'LIST') throw new RangeError('접속기록 사건의 초대권 목록에 맞지 않는 행동이다');
  return attendeeFilterOf(e);
}

function shippingFilterOf(e: DataAccessed): Record<string, unknown> {
  if ([e.eventId, e.pageLimit, e.cursor].some((v) => v !== undefined)) throw new RangeError('접속기록 사건의 배송지에 예매자 명단 칸이 있다');
  const conditions = [e.itemStatuses, e.productId, e.orderedFrom, e.orderedTo];
  if (e.action === 'VIEW_UNMASKED') {
    if (!nonEmpty(e.orderId)) throw new RangeError('접속기록 사건의 배송지 보기에 주문이 없다');
    if (conditions.some((v) => v !== undefined)) throw new RangeError('접속기록 사건의 배송지 보기에 명단 조건이 있다');
    return { orderId: e.orderId };
  }
  if (e.action !== 'DOWNLOAD') throw new RangeError('접속기록 사건의 배송지에 맞지 않는 행동이다');
  if (e.itemStatuses === undefined) throw new RangeError('접속기록 사건의 배송 명단에 항목 상태 조건이 없다');
  if (e.orderId !== undefined) throw new RangeError('접속기록 사건의 배송 명단에 주문 칸이 있다');
  return {
    statuses: e.itemStatuses,
    ...(e.productId === undefined ? {} : { productId: e.productId }),
    ...(e.orderedFrom === undefined ? {} : { from: e.orderedFrom }),
    ...(e.orderedTo === undefined ? {} : { to: e.orderedTo }),
  };
}

export type AdminDataAccessRecordResult = 'recorded' | 'duplicate' | 'conflict';

export interface AdminDataAccessStore {
  /** 행 넣기와 appendAuditIn을 한 트랜잭션에. 같은 id·같은 사건 내용이면 'duplicate'(받은 시각 recorded_at은 내용이 아니다), 같은 id·다른 내용이면 'conflict' */
  record(row: AdminDataAccessRow): Promise<AdminDataAccessRecordResult>;
  /** FR-064 매일 탐지·월 정기 점검이 읽는 면. occurred_at이 [fromMs, toMs)인 행, occurred_at·id 순 */
  between(fromMs: number, toMs: number): Promise<readonly AdminDataAccessRow[]>;
}

/** 화면에 보이는 내려받기 기록 한 줄. 접속지와 거른 조건은 읽지 않는다 */
export type DownloadRecord = Pick<AdminDataAccessRow, 'id' | 'occurredAtMs' | 'adminAccountId' | 'actorRole' | 'promoterId' | 'targetKind' | 'eventId' | 'reason' | 'targetCount' | 'format'>;

/** 앞 쪽 마지막 줄의 자리 */
export type DownloadRecordPosition = Pick<DownloadRecord, 'occurredAtMs' | 'id'>;

/** 내려받기 기록 읽기(SCR-031 '명단 다운로드 기록'). 최근 것부터(occurred_at·id 내림차순), after 뒤의 것을 limit줄까지 */
export interface DownloadRecordReader {
  downloads(q: { eventId?: string; after?: DownloadRecordPosition; limit: number }): Promise<readonly DownloadRecord[]>;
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
  format: 'CSV' | 'XLSX' | 'PDF' | 'JSON' | null;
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

type DownloadRawRow = Pick<RawRow, 'id' | 'occurred_at' | 'admin_account_id' | 'actor_role' | 'promoter_id' | 'target_kind' | 'event_id' | 'reason' | 'target_count' | 'format'>;

const downloadRecordOfRaw = (r: DownloadRawRow): DownloadRecord => ({
  id: r.id,
  occurredAtMs: new Date(r.occurred_at).getTime(),
  adminAccountId: r.admin_account_id,
  actorRole: r.actor_role,
  promoterId: r.promoter_id,
  targetKind: r.target_kind,
  eventId: r.event_id,
  reason: r.reason,
  targetCount: Number(r.target_count),
  format: r.format,
});

/** 최근 것 먼저. 같은 시각이면 id가 큰 것 먼저 */
const latestFirst = (a: DownloadRecordPosition, b: DownloadRecordPosition): number => b.occurredAtMs - a.occurredAtMs || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/** 시험·local용 메모리 저장소. 실제 접속기록은 DrizzleAdminDataAccessStore가 쓴다 */
export class MemoryAdminDataAccessStore implements AdminDataAccessStore, DownloadRecordReader {
  readonly rows: AdminDataAccessRow[] = [];

  constructor(private readonly chain: AuditChain) {}

  async record(row: AdminDataAccessRow): Promise<AdminDataAccessRecordResult> {
    const existing = this.rows.find((r) => r.id === row.id);
    // recorded_at은 받은 시각(메타데이터)이라 다시 받은 사건과 값이 달라도 같은 내용이다. 나머지 칸이 모두 같아야 duplicate다
    if (existing) return adminDataAccessRowSha256(existing) === adminDataAccessRowSha256({ ...row, recordedAtMs: existing.recordedAtMs }) ? 'duplicate' : 'conflict';
    this.rows.push(row);
    await this.chain.append(this.#auditOf(row));
    return 'recorded';
  }

  async between(fromMs: number, toMs: number): Promise<readonly AdminDataAccessRow[]> {
    return this.rows.filter((r) => r.occurredAtMs >= fromMs && r.occurredAtMs < toMs).sort((a, b) => (a.occurredAtMs - b.occurredAtMs) || (a.id < b.id ? -1 : 1));
  }

  async downloads({ eventId, after, limit }: Parameters<DownloadRecordReader['downloads']>[0]): Promise<readonly DownloadRecord[]> {
    return this.rows
      .filter((r) => r.action === 'DOWNLOAD' && (eventId === undefined || r.eventId === eventId) && (after === undefined || latestFirst(after, r) < 0))
      .sort(latestFirst)
      .slice(0, limit)
      .map(({ id, occurredAtMs, adminAccountId, actorRole, promoterId, targetKind, eventId: ofEvent, reason, targetCount, format }) => ({
        id, occurredAtMs, adminAccountId, actorRole, promoterId, targetKind, eventId: ofEvent, reason, targetCount, format,
      }));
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
export class DrizzleAdminDataAccessStore implements AdminDataAccessStore, DownloadRecordReader {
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
        // recorded_at은 받은 시각(메타데이터)이라 다시 받은 사건과 값이 달라도 같은 내용이다. 접속지는 DB inet 정규 표기로 맞춘다
        return adminDataAccessRowSha256({ ...row, sourceIp: existing.sourceIp, recordedAtMs: existing.recordedAtMs }) === adminDataAccessRowSha256(existing) ? 'duplicate' : 'conflict';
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

  // occurred_at은 밀리초까지만 쓰므로(record) 커서의 밀리초로 자리를 잃지 않는다. 차례는 admin_data_access_occurred_idx를 거꾸로 읽는다
  async downloads({ eventId, after, limit }: Parameters<DownloadRecordReader['downloads']>[0]): Promise<readonly DownloadRecord[]> {
    const ofEvent = eventId === undefined ? sql`` : sql`and event_id = ${eventId}::uuid`;
    const older = after === undefined ? sql`` : sql`and (occurred_at, id) < (${new Date(after.occurredAtMs)}::timestamptz, ${after.id}::uuid)`;
    const rows = (await this.database.db.execute(sql`
      select id::text as id, occurred_at, admin_account_id::text as admin_account_id, actor_role, promoter_id::text as promoter_id,
        target_kind, event_id::text as event_id, reason, target_count, format
      from admin_data_access
      where action = 'DOWNLOAD' ${ofEvent} ${older}
      order by occurred_at desc, id desc
      limit ${limit}`)).rows as unknown as DownloadRawRow[];
    return rows.map(downloadRecordOfRaw);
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
