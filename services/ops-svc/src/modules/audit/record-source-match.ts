// 감사 기록과 원본 행의 대조(B3-H03). 체인의 정규화 기록(record_json)이 가리키는 원본 행을 다시 읽어 같은 내용인지 본다.
// 기록 종류마다 함수 하나이고, DrizzleAuditChain.sourceMatches(checkpoint.ts)가 부른다. 읽기만 한다.
import { createHash } from 'node:crypto';
import type { Database } from '@peaket/platform';
import { sql, type SQL } from 'drizzle-orm';
import type { AuditRecord } from './audit.js';
import { ADMIN_DATA_ACCESS_RECORD_TYPE, adminDataAccessRowOfRaw, adminDataAccessRowSha256, type AdminDataAccessRawRow } from './data-access.js';
import { ADMIN_DATA_ACCESS_PURGE_RECORD_TYPE } from './data-access-purge.js';

type SourceDatabase = Pick<Database, 'db'>;
type Payload = AuditRecord['payload'];

/** 시스템 행위자의 가명 참조(운영 명령 모듈의 SYSTEM_ACTOR_REF와 같은 값, ADR-0340 결정 8) */
const SYSTEM_REF = '00000000-0000-0000-0000-000000000000';

const sortJson = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(sortJson);
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map((k) => [k, sortJson((v as Record<string, unknown>)[k])]));
  return v;
};
/** 키 차례에 흔들리지 않는 JSON의 SHA-256(16진). 운영 명령 모듈 recordDigest와 같은 규칙이다(dry-run 기록 지문 대조) */
const digestOf = (raw: unknown): string => {
  const v = typeof raw === 'string' ? (JSON.parse(raw) as unknown) : raw;
  return createHash('sha256').update(JSON.stringify(sortJson(v ?? null))).digest('hex');
};

const exists = async (database: SourceDatabase, query: SQL): Promise<boolean> => (await database.db.execute(query)).rows.length > 0;

/** 명령 만들기: 명령 행과 처음 사건들(만듦 → dry-run → 첫 상태) */
async function commandCreatedMatches(database: SourceDatabase, id: string, p: Payload): Promise<boolean> {
  const [row] = (await database.db.execute(sql`
          select type, reason, requested_by, requested_role from ops_command where id = ${id}::uuid`)).rows as {
    type: string;
    reason: string;
    requested_by: string;
    requested_role: string;
  }[];
  if (!row || row.type !== p.type || row.reason !== p.reason || row.requested_by !== p.requestedBy) return false;
  const by = sql`actor_ref = ${row.requested_by} and actor_role = ${row.requested_role} and reason = ${row.reason}`;
  if (!(await exists(database, sql`select 1 from command_event where command_id = ${id}::uuid and seq = 1 and type = 'CREATED' and ${by}`))) return false;
  // 0021 이전 기록은 dry-run 사건 없이 두 번째 사건이 첫 상태다
  if (p.dryRunSha256 === undefined) return exists(database, sql`select 1 from command_event where command_id = ${id}::uuid and seq = 2 and type = ${String(p.state)} and ${by}`);
  const [dry] = (await database.db.execute(sql`select dry_run from command_event where command_id = ${id}::uuid and seq = 2 and type = 'DRY_RUN' and ${by}`)).rows as { dry_run: unknown }[];
  if (!dry || digestOf(dry.dry_run) !== p.dryRunSha256) return false;
  return exists(database, sql`select 1 from command_event where command_id = ${id}::uuid and seq = 3 and type = ${String(p.state)} and ${by}`);
}

/** 시스템이 스스로 낸 명령: 명령 행과 첫 DISPATCHED 사건의 dry-run 지문 */
async function autoActionMatches(database: SourceDatabase, id: string, p: Payload): Promise<boolean> {
  const [row] = (await database.db.execute(sql`select type, reason, requested_by from ops_command where id = ${id}::uuid`)).rows as { type: string; reason: string; requested_by: string }[];
  if (!row || row.type !== p.type || row.reason !== p.reason || row.requested_by !== SYSTEM_REF || p.requestedBy !== SYSTEM_REF) return false;
  const [ev] = (await database.db.execute(sql`select dry_run from command_event where command_id = ${id}::uuid and seq = 1 and type = 'DISPATCHED' and actor_ref = ${SYSTEM_REF}`)).rows as { dry_run: unknown }[];
  return ev !== undefined && digestOf(ev.dry_run) === p.dryRunSha256;
}

/** 명령 승인·거부: 승인 행과 같은 결정의 사건 */
async function commandDecisionMatches(database: SourceDatabase, id: string, p: Payload, decision: 'APPROVED' | 'REJECTED'): Promise<boolean> {
  // 승인 기한이 지나 시스템이 닫은 거부는 승인 행 없이 사건만 있다(ADR-0340 결정 4)
  if (p.approverRef === SYSTEM_REF) {
    return decision === 'REJECTED' && exists(database, sql`select 1 from command_event where command_id = ${id}::uuid and type = 'REJECTED' and actor_ref = ${SYSTEM_REF} and reason = 'approval-expired'`);
  }
  const [row] = (await database.db.execute(sql`
          select decision, approver_role, reason from command_approval where command_id = ${id}::uuid and approver_ref = ${String(p.approverRef)}`)).rows as {
    decision: string;
    approver_role: string;
    reason: string | null;
  }[];
  if (!row || row.decision !== decision || row.approver_role !== p.approverRole) return false;
  if ((row.reason ?? undefined) !== p.reason) return false;
  return exists(database, sql`
          select 1 from command_event where command_id = ${id}::uuid and type = ${decision}
            and actor_ref = ${String(p.approverRef)} and actor_role = ${String(p.approverRole)}`);
}

/** 명령 실행 시작: 시도 수와 DISPATCHED 사건 */
async function executionStartedMatches(database: SourceDatabase, id: string, p: Payload): Promise<boolean> {
  const [row] = (await database.db.execute(sql`select attempts from ops_command where id = ${id}::uuid`)).rows as { attempts: number | string }[];
  if (!row || Number(row.attempts) < Number(p.attempt)) return false;
  // 행위자는 시스템(처음 실행) 또는 다시 한 사람의 가명 참조다. 0021 이전 기록은 'system'
  const actor = typeof p.actorRef === 'string' ? p.actorRef : 'system';
  return exists(database, sql`select 1 from command_event where command_id = ${id}::uuid and type = 'DISPATCHED' and actor_ref = ${actor}`);
}

/** 회차 취소 요청의 여러 단계: 요청 행의 바뀌지 않는 칸 */
async function eventCancellationMatches(database: SourceDatabase, id: string, p: Payload): Promise<boolean> {
  const [row] = (await database.db.execute(sql`
          select event_id, kind, reason, requested_by from event_cancellation_request where request_id = ${id}::uuid`)).rows as {
    event_id: string;
    kind: string;
    reason: string;
    requested_by: string;
  }[];
  if (!row) return false;
  return row.event_id === p.eventId && row.kind === p.kind && row.reason === p.requestReason && row.requested_by === p.requestedBy;
}

/** 지급 승인의 여러 단계: 공용 승인 행과 지급 묶음 상세 */
async function payoutApprovalMatches(database: SourceDatabase, id: string, p: Payload): Promise<boolean> {
  // 앱이 실제로 읽는 공용 승인 표와 견준다. 지급일은 시간대로 하루가 밀리지 않게 글자로 읽는다(ADR-0465)
  const [row] = (await database.db.execute(sql`
          select r.target_ref, d.batch_id, d.pg, d.pg_store, d.payout_date::text as payout_date, r.amount, d.statement_count, r.requested_by
            from approval_request r join payout_batch_approval d on d.approval_id = r.id
           where r.id = ${id}::uuid and r.kind = 'PAYOUT_BATCH'`)).rows as {
    target_ref: string;
    batch_id: string;
    pg: string;
    pg_store: string;
    payout_date: string;
    amount: number | string;
    statement_count: number | string;
    requested_by: string;
  }[];
  if (!row) return false;
  return (
    row.target_ref === p.batchId &&
    row.batch_id === p.batchId &&
    row.pg === p.pg &&
    row.pg_store === p.pgStore &&
    row.payout_date === p.payoutDate &&
    Number(row.amount) === Number(p.amount) &&
    Number(row.statement_count) === Number(p.statementCount) &&
    row.requested_by === p.requesterId
  );
}

/** 포트원 지급 실행: 그 묶음의 처음 승인 금액 */
async function portonePayoutMatches(database: SourceDatabase, id: string, p: Payload): Promise<boolean> {
  const [row] = (await database.db.execute(sql`
          select r.amount from payout_batch_approval d join approval_request r on r.id = d.approval_id
           where d.batch_id = ${String(p.batchId)}::uuid and r.kind = 'PAYOUT_BATCH' order by r.created_at, r.id limit 1`)).rows as { amount: number | string }[];
  return !row || Number(row.amount) === Number(p.amount);
}

/** 관리 계정 개인정보 열람: 행 해시 */
async function dataAccessMatches(database: SourceDatabase, id: string, p: Payload): Promise<boolean> {
  // 2026-12-03 이전 팬 열람 기록은 admin_data_access 행 없이 체인에만 있었다(과도기). 그 기록은 원본 대조 대상이 아니다
  if (typeof p.rowSha256 !== 'string') return true;
  const [row] = (await database.db.execute(sql`
          select id::text as id, admin_account_id::text as admin_account_id, actor_role, promoter_id::text as promoter_id,
                 action, target_kind, event_id::text as event_id, filter, occurred_at, reason, target_count, format,
                 host(source_ip) as source_ip, source_service, recorded_at, retain_until
          from admin_data_access where id = ${id}::uuid`)).rows as unknown as AdminDataAccessRawRow[];
  // 보존 끝 파기로 지운 행은 파기 기록(0056, 같은 트랜잭션에 남긴 행 해시)으로 대조한다. 파기 기록 없이 사라진 행은 변조다
  if (!row) return exists(database, sql`select 1 from admin_data_access_purge where id = ${id}::uuid and row_sha256 = ${p.rowSha256}`);
  return adminDataAccessRowSha256(adminDataAccessRowOfRaw(row)) === p.rowSha256;
}

/** 열람 기록 파기: 파기 기록과 원래 행의 없음 */
async function dataAccessPurgeMatches(database: SourceDatabase, id: string, p: Payload): Promise<boolean> {
  // 파기 증거: 같은 행 ID·행 해시·배치의 파기 기록이 있고, 원래 행은 더 없어야 한다
  if (typeof p.rowSha256 !== 'string' || typeof p.purgeBatchId !== 'string') return false;
  if (await exists(database, sql`select 1 from admin_data_access where id = ${id}::uuid`)) return false;
  return exists(database, sql`select 1 from admin_data_access_purge where id = ${id}::uuid and row_sha256 = ${p.rowSha256} and batch_id = ${p.purgeBatchId}::uuid`);
}

/** 체크포인트 만들기: 체크포인트 행 */
async function checkpointCreatedMatches(database: SourceDatabase, id: string, p: Payload): Promise<boolean> {
  const [row] = (await database.db.execute(sql`
          select from_seq, to_seq, encode(root_hash, 'hex') as root_hash, encode(prev_hash, 'hex') as prev_hash,
                 anchor_ref, signature, no, kind, encode(checkpoint_hash, 'hex') as checkpoint_hash
          from audit_checkpoint where id = ${id}::uuid`)).rows as {
    from_seq: number | string;
    to_seq: number | string;
    root_hash: string;
    prev_hash: string;
    anchor_ref: string | null;
    signature: string | null;
    no: number | string | null;
    kind: string | null;
    checkpoint_hash: string | null;
  }[];
  if (!row) return false;
  const base = Number(row.from_seq) === Number(p.fromSeq) && Number(row.to_seq) === Number(p.toSeq) && row.root_hash === p.rootHash && row.prev_hash === p.prevCheckpointHash;
  if (!base) return false;
  // 0023 뒤 기록(kind 있음)은 만들 때의 값만 대조한다(서명·게시 칸은 게시 작업이 나중에 채운다)
  if (p.kind !== undefined) {
    if (row.kind !== p.kind) return false;
    if (p.kind === 'EXECUTION') return row.no === null;
    return row.no !== null && Number(row.no) === Number(p.no) && row.checkpoint_hash === p.checkpointHash;
  }
  return (row.anchor_ref ?? undefined) === p.anchorRef && (row.signature ?? undefined) === p.signature;
}

/** 기록 종류가 가리키는 원본 행이 기록과 같은 내용인가. 원본 대조 대상이 아닌 종류는 참이다 */
export async function recordSourceMatches(database: SourceDatabase, record: AuditRecord): Promise<boolean> {
  const id = record.recordId;
  const p = record.payload;
  switch (record.recordType) {
    case 'COMMAND_CREATED':
      return commandCreatedMatches(database, id, p);
    case 'COMMAND_AUTO_ACTION':
      return autoActionMatches(database, id, p);
    case 'COMMAND_APPROVED':
    case 'COMMAND_REJECTED':
      return commandDecisionMatches(database, id, p, record.recordType === 'COMMAND_APPROVED' ? 'APPROVED' : 'REJECTED');
    case 'COMMAND_EXECUTION_STARTED':
      return executionStartedMatches(database, id, p);
    case 'COMMAND_EXECUTION_FAILED':
      return exists(database, sql`
          select 1 from command_event where command_id = ${id}::uuid and type = 'FAILED' and actor_ref in ('system', ${SYSTEM_REF}) and reason = ${String(p.reason)}`);
    case 'COMMAND_SUCCEEDED':
      return exists(database, sql`
          select 1 from command_event where command_id = ${id}::uuid and type = 'SUCCEEDED' and actor_ref in ('system', ${SYSTEM_REF}) and actor_role = 'system'`);
    case 'COMMAND_ACKED':
      return exists(database, sql`select 1 from command_event where command_id = ${id}::uuid and type = 'ACKED' and actor_ref = ${SYSTEM_REF}`);
    case 'EVENT_CANCELLATION_REQUESTED':
    case 'EVENT_CANCELLATION_JUDGED':
    case 'EVENT_CANCELLATION_APPROVED':
    case 'EVENT_CANCELLATION_REJECTED':
    case 'EVENT_CANCELLATION_FINALLY_REJECTED':
    case 'EVENT_CANCELLATION_PAUSED':
    case 'EVENT_CANCELLATION_RESUMED':
      return eventCancellationMatches(database, id, p);
    case 'PAYOUT_APPROVAL_REQUESTED':
    case 'PAYOUT_BATCH_EXECUTING':
    case 'PAYOUT_BATCH_DONE':
    case 'PAYOUT_BATCH_FAILED':
    case 'PAYOUT_APPROVAL_REJECTED':
      return payoutApprovalMatches(database, id, p);
    case 'PAYOUT_PORTONE_EXECUTION':
      return portonePayoutMatches(database, id, p);
    case ADMIN_DATA_ACCESS_RECORD_TYPE:
      return dataAccessMatches(database, id, p);
    case ADMIN_DATA_ACCESS_PURGE_RECORD_TYPE:
      return dataAccessPurgeMatches(database, id, p);
    case 'PROVISION_LEDGER_PURGED':
      // 기관 제공 대장의 파기 증거(ops 0086): 원래 행은 더 없어야 한다
      return !(await exists(database, sql`select 1 from provision_ledger where id = ${id}::uuid`));
    case 'AUDIT_CHECKPOINT_CREATED':
      return checkpointCreatedMatches(database, id, p);
    default:
      return true;
  }
}
