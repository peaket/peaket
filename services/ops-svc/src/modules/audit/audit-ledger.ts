// 감사 원장(audit_chain) 읽기: 기간·종류·행위자로 거른 목록과 기간 내보내기(SCR-031 ①④⑤, FR-031, control-tower §7, ADR-0679).
// 원장의 payload는 종류마다 모양이 다르다. 목록은 누가·언제·무엇을·어느 기록에만 뽑아 주고 payload는 싣지 않는다.
// 내보내기는 반대로 원문을 그대로 준다: 받은 쪽이 record_sha256 = SHA-256(prev_hash || recordJson)을 다시 계산할 수 있어야 한다.
import type { Database } from '@peaket/platform';
import { sql, type SQL } from 'drizzle-orm';
import { canonicalAuditRecord, type AuditEntry } from './audit.js';
import { auditRecordFromJson } from './checkpoint.js';
import { ADMIN_DATA_ACCESS_RECORD_TYPE } from './data-access.js';

const SYSTEM_ACTOR = '00000000-0000-0000-0000-000000000000';

/** 종류마다 기록 이름의 앞머리. 어느 앞머리에도 맞지 않으면 OTHER다 */
const PREFIXES = {
  COMMAND: ['COMMAND_', 'POST_REVIEW_', 'GO_NO_GO_', 'scanner_device_command'],
  APPROVAL: ['APPROVAL_', 'CONTRACT_CHANGE_', 'PAYMENT_OPS_', 'SETTLEMENT_ADJUSTMENT_', 'EVENT_CANCELLATION_', 'PAYOUT_', 'SELLER_PROFILE_', 'PRIORITY_GRANT_', 'PAYMENT_TOOL_'],
  ACCOUNT: ['ADMIN_ACCOUNT_', 'ACCOUNT_'],
  ACCESS: ['ADMIN_DATA_ACCESS', 'ADMIN_ACCESS_LOG', 'ACCESS_LOG_', 'RESEARCH_EXPORT', 'RESTRICTION_APPEAL_VIEWED', 'RECLAIM_APPEAL_VIEWED', 'ANALYSIS_'],
  LEGAL: ['DATA_REQUEST_', 'NOTICE_CREATED', 'NOTICE_VIEWED', 'NOTICE_WITHDRAWN', 'SECURITY_INCIDENT_', 'TAKEDOWN_', 'RETENTION_HOLD_', 'REQUEST_SUBJECT_', 'SUBMISSION_FILE_', 'AGENCY_ORIGINAL_', 'PROVISION_LEDGER_'],
  INVESTIGATION: ['FRAUD_', 'EVIDENCE_', 'OBJECTION'],
  CONTENT: ['NOTICE_TEMPLATE_', 'NOTIFICATION_', 'HOME_LAYOUT_', 'PARTNER_NOTICE_', 'CS_', 'DECISION_RECORD_'],
  INTEGRITY: ['AUDIT_', 'SHUFFLE_COMMIT_'],
} as const satisfies Record<string, readonly string[]>;

type NamedCategory = keyof typeof PREFIXES;
export type AuditCategory = NamedCategory | 'OTHER';
const NAMED = Object.keys(PREFIXES) as NamedCategory[];

export const isAuditCategory = (v: string): v is AuditCategory => v === 'OTHER' || (NAMED as readonly string[]).includes(v);

export function auditCategoryOf(recordType: string): AuditCategory {
  return NAMED.find((c) => PREFIXES[c].some((p) => recordType.startsWith(p))) ?? 'OTHER';
}

/** 사유에 조사 대상이나 요청 대상자의 이야기가 섞이는 종류. 목록에는 사유를 싣지 않는다(조사관 지정과 자료 화면의 권한이 따로 있다) */
const REASON_HIDDEN: readonly AuditCategory[] = ['INVESTIGATION', 'LEGAL', 'ACCESS'];

/**
 * 행위자를 적는 칸의 이름이 기록마다 다르다. 앞에서부터 있는 것을 쓴다. 메모리와 DB가 같은 차례를 쓴다.
 * 다른 서비스가 보낸 기록은 actorRef가 받은 시스템이고 그 일을 한 사람은 actorAccountId에 있다. 그래서 actorAccountId가 가장 앞이다
 */
const ACTOR_KEYS = ['actorAccountId', 'actorRef', 'actorId', 'actorAdminAccountId', 'actedBy', 'requesterRef', 'requestedBy', 'requesterId', 'approverRef', 'approverId', 'submitterRef', 'reviewerRef', 'createdBy'] as const;
const ROLE_KEYS = ['actorRole', 'requesterRole', 'requestedRole', 'approverRole'] as const;
/** 받은 시스템의 역할. 사람이 한 기록에서는 역할로 치지 않고 다음 칸을 본다 */
const SYSTEM_ROLE = 'system';

export type AuditActorKind = 'PERSON' | 'SYSTEM';

/** 목록 한 줄 */
export interface AuditLedgerRow {
  readonly seq: number;
  readonly recordedAtMs: number;
  readonly recordType: string;
  readonly category: AuditCategory;
  readonly recordId: string;
  readonly actorKind: AuditActorKind;
  /** 시스템이 남긴 기록이면 null */
  readonly actorId: string | null;
  readonly actorRole: string | null;
  readonly reason: string | null;
}

/** 내보내는 한 줄: 해시를 다시 계산할 수 있는 원문 */
export interface AuditLedgerRaw {
  readonly seq: number;
  /** 원문을 함께 적기 전(마이그레이션 0012 앞)의 기록이면 null */
  readonly recordJson: string | null;
  readonly prevHash: string;
  readonly recordSha256: string;
}

export interface AuditLedgerFilter {
  readonly fromMs: number;
  /** 이 시각은 넣지 않는다 */
  readonly toMs: number;
  readonly category?: AuditCategory;
  readonly actorKind?: AuditActorKind;
  readonly actorId?: string;
}

export type AuditLedgerPosition = Pick<AuditLedgerRow, 'recordedAtMs' | 'seq'>;

export interface AuditLedgerReader {
  /** 최근 것부터 limit줄까지, after 뒤의 것 */
  list(filter: AuditLedgerFilter, page: { after?: AuditLedgerPosition; limit: number }): Promise<readonly AuditLedgerRow[]>;
  /** 원장 차례(seq)로 limit줄까지 */
  raw(filter: AuditLedgerFilter, limit: number): Promise<readonly AuditLedgerRaw[]>;
}

/** 원장에서 읽은 한 줄. accessActorId·accessActorRole은 접속기록 줄이 가리키는 admin_data_access의 값이다(원장에는 행 해시만 있다) */
interface LedgerSource {
  readonly seq: number;
  readonly recordedAtMs: number;
  readonly recordType: string;
  readonly recordId: string;
  readonly payload: Record<string, unknown>;
  readonly accessActorId: string | null;
  readonly accessActorRole: string | null;
}

const textAt = (payload: Record<string, unknown>, keys: readonly string[]): string | null => {
  for (const k of keys) {
    const v = payload[k];
    if (typeof v === 'string' && v !== '') return v;
  }
  return null;
};

function personRoleOf(s: LedgerSource): string | null {
  const written = textAt(s.payload, ROLE_KEYS);
  return (written === SYSTEM_ROLE ? null : written) ?? s.accessActorRole ?? textAt(s.payload, ['role']);
}

function rowOf(s: LedgerSource): AuditLedgerRow {
  const category = auditCategoryOf(s.recordType);
  const actor = textAt(s.payload, ACTOR_KEYS) ?? s.accessActorId;
  const isPerson = actor !== null && actor !== SYSTEM_ACTOR;
  return {
    seq: s.seq,
    recordedAtMs: s.recordedAtMs,
    recordType: s.recordType,
    category,
    recordId: s.recordId,
    actorKind: isPerson ? 'PERSON' : 'SYSTEM',
    actorId: isPerson ? actor : null,
    actorRole: isPerson ? personRoleOf(s) : null,
    reason: REASON_HIDDEN.includes(category) ? null : textAt(s.payload, ['reason']),
  };
}

const latestFirst = (a: AuditLedgerPosition, b: AuditLedgerPosition): number => b.recordedAtMs - a.recordedAtMs || b.seq - a.seq;

/** 시험·local용. 같은 체인의 기록을 읽는다 */
export class MemoryAuditLedger implements AuditLedgerReader {
  constructor(private readonly chain: { readonly entries: readonly AuditEntry[] }) {}

  async list(filter: AuditLedgerFilter, { after, limit }: { after?: AuditLedgerPosition; limit: number }): Promise<readonly AuditLedgerRow[]> {
    return this.#rows(filter)
      .sort(latestFirst)
      .filter((r) => after === undefined || latestFirst(after, r) < 0)
      .slice(0, limit);
  }

  async raw(filter: AuditLedgerFilter, limit: number): Promise<readonly AuditLedgerRaw[]> {
    const seqs = new Set(this.#rows(filter).map((r) => r.seq));
    return this.chain.entries
      .filter((e) => seqs.has(e.seq))
      .sort((a, b) => a.seq - b.seq)
      .slice(0, limit)
      .map((e) => ({ seq: e.seq, recordJson: canonicalAuditRecord(e.record), prevHash: e.prevHash, recordSha256: e.hash }));
  }

  #rows({ fromMs, toMs, category, actorKind, actorId }: AuditLedgerFilter): AuditLedgerRow[] {
    return this.chain.entries
      .map((e) => rowOf({ seq: e.seq, recordedAtMs: e.createdAtMs, recordType: e.recordType, recordId: e.recordId, payload: e.record.payload, accessActorId: null, accessActorRole: null }))
      .filter((r) => r.recordedAtMs >= fromMs && r.recordedAtMs < toMs)
      .filter((r) => (category === undefined || r.category === category) && (actorKind === undefined || r.actorKind === actorKind) && (actorId === undefined || r.actorId === actorId));
  }
}

const PAYLOAD = sql`c.record_json->'payload'`;
const ACTOR = sql`coalesce(${sql.join(ACTOR_KEYS.map((k) => sql`nullif(${PAYLOAD}->>${k}::text, '')`), sql`, `)}, a.admin_account_id::text)`;
const startsWithAny = (prefixes: readonly string[]): SQL => sql`(${sql.join(prefixes.map((p) => sql`starts_with(c.record_type, ${p})`), sql` or `)})`;

/** 한 기록은 앞에 적힌 종류 하나에만 든다. auditCategoryOf와 같게, 앞 종류에 맞는 것은 뺀다 */
function inCategory(category: AuditCategory): SQL {
  if (category === 'OTHER') return sql`and not ${startsWithAny(NAMED.flatMap((c) => PREFIXES[c]))}`;
  const earlier = NAMED.slice(0, NAMED.indexOf(category)).flatMap((c) => PREFIXES[c]);
  return sql`and ${startsWithAny(PREFIXES[category])} ${earlier.length === 0 ? sql`` : sql`and not ${startsWithAny(earlier)}`}`;
}

function byActorKind(kind: AuditActorKind): SQL {
  return kind === 'PERSON' ? sql`and ${ACTOR} <> ${SYSTEM_ACTOR}` : sql`and coalesce(${ACTOR}, ${SYSTEM_ACTOR}) = ${SYSTEM_ACTOR}`;
}

const whereOf = ({ fromMs, toMs, category, actorKind, actorId }: AuditLedgerFilter): SQL => sql`
  c.created_at >= ${new Date(fromMs)}::timestamptz and c.created_at < ${new Date(toMs)}::timestamptz
  ${category === undefined ? sql`` : inCategory(category)}
  ${actorKind === undefined ? sql`` : byActorKind(actorKind)}
  ${actorId === undefined ? sql`` : sql`and ${ACTOR} = ${actorId}`}`;

const FROM = sql`audit_chain c left join admin_data_access a on c.record_type = ${ADMIN_DATA_ACCESS_RECORD_TYPE} and a.id = c.record_id`;

/** PostgreSQL 원장. 차례는 audit_chain_created_idx(created_at, seq)를 거꾸로 읽는다 */
export class DrizzleAuditLedger implements AuditLedgerReader {
  constructor(private readonly database: Database) {}

  async list(filter: AuditLedgerFilter, { after, limit }: { after?: AuditLedgerPosition; limit: number }): Promise<readonly AuditLedgerRow[]> {
    const older = after === undefined ? sql`` : sql`and (c.created_at, c.seq) < (${new Date(after.recordedAtMs)}::timestamptz, ${after.seq}::bigint)`;
    const { rows } = await this.database.db.execute(sql`
      select c.seq, c.created_at, c.record_type, c.record_id::text as record_id, ${PAYLOAD} as payload,
        a.admin_account_id::text as access_actor_id, a.actor_role as access_actor_role
      from ${FROM}
      where ${whereOf(filter)} ${older}
      order by c.created_at desc, c.seq desc
      limit ${limit}`);
    return (rows as { seq: string | number; created_at: Date | string; record_type: string; record_id: string; payload: Record<string, unknown> | null; access_actor_id: string | null; access_actor_role: string | null }[]).map((r) =>
      rowOf({
        seq: Number(r.seq),
        recordedAtMs: new Date(r.created_at).getTime(),
        recordType: r.record_type,
        recordId: r.record_id,
        payload: r.payload ?? {},
        accessActorId: r.access_actor_id,
        accessActorRole: r.access_actor_role,
      }),
    );
  }

  async raw(filter: AuditLedgerFilter, limit: number): Promise<readonly AuditLedgerRaw[]> {
    const { rows } = await this.database.db.execute(sql`
      select c.seq, c.record_json, encode(c.prev_hash, 'hex') as prev_hash, encode(c.record_sha256, 'hex') as record_sha256
      from ${FROM}
      where ${whereOf(filter)}
      order by c.seq
      limit ${limit}`);
    return (rows as { seq: string | number; record_json: unknown; prev_hash: string | null; record_sha256: string }[]).map((r) => {
      // jsonb는 칸 차례를 바꿔 담는다. 해시를 계산한 정규화 글로 되돌려 준다
      const record = auditRecordFromJson(r.record_json);
      return { seq: Number(r.seq), recordJson: record === undefined ? null : canonicalAuditRecord(record), prevHash: r.prev_hash ?? '', recordSha256: r.record_sha256 };
    });
  }
}
