// 파기 기록과 다시 지우기(ADR-0555, FR-044, V-T32, docs/security/data-classification.md '백업 보존 상한과 파기').
// - 서비스가 개인정보를 지울 때 erasureMessages가 만든 사건(audit.data-erased)을 지우기와 같은 트랜잭션의 Outbox에 적는다.
// - 백업을 되살리면 옛 개인정보가 다시 보인다. ops-svc의 작업이 그 기록을 읽어 reapplyErasure로 다시 지운다.
// - 다시 지울 수 있는 것은 아래 목록(ERASURE_TARGETS)뿐이다. 표·칸 이름은 이 파일의 글자이고, 기록에서 오는 값은 ID뿐이라 매개변수로만 들어간다.
// - 기록에는 이름·연락처 같은 원문을 넣지 않는다. ID도 꼴이 맞아야 받는다.
// 새 파기를 더하면 여기에 대상을 더하고, 지우는 자리에서 erasureMessages를 부르고, tools/ci/erasure-coverage.json에 적는다.
import { createHash } from 'node:crypto';
import type { Clock } from './clock.js';
import type { Database, DbTransaction } from './database.js';
import { type OutboxMessage, writeOutbox } from './outbox.js';
import { uuidv7 } from './uuid.js';

export const DATA_ERASED_TOPIC = 'audit.data-erased';
/** 기록 하나에 싣는 ID 수 [가정]. 사건 하나가 수십 KB를 넘지 않게 나눈다 */
export const ERASURE_REFS_PER_RECORD = 1_000;

export type ErasureBasis = 'WITHDRAWAL' | 'RETENTION_EXPIRED';
export type ErasureRefKind = 'ACCOUNT' | 'ROW' | 'PARTITION';
export type ErasureMethod = 'DELETE' | 'CLEAR' | 'DROP_PARTITION';

interface ErasureStep {
  table: string;
  method: ErasureMethod;
  /** $1은 ID 배열, $2는 지운 시각이다 */
  apply: string;
  /** 아직 지워지지 않은 행 수(n). 0이면 이 단계는 끝난 것이다 */
  pending: string;
}

export interface ErasureTarget {
  refKind: ErasureRefKind;
  steps: readonly ErasureStep[];
}

const del = (table: string, where: string): ErasureStep => ({
  table,
  method: 'DELETE',
  apply: `delete from ${table} where ${where}`,
  pending: `select count(*)::int as n from ${table} where ${where}`,
});
const clear = (table: string, set: string, where: string): ErasureStep => ({
  table,
  method: 'CLEAR',
  apply: `update ${table} set ${set} where ${where}`,
  pending: `select count(*)::int as n from ${table} where ${where}`,
});
const byId = (table: string, key = 'id') => del(table, `${key} = any($1::uuid[])`);
const byAccount = (table: string) => byId(table, 'account_id');

const SESSIONS_OF = '(select id from session where account_id = any($1::uuid[]))';

/** 서비스마다 다시 지울 수 있는 대상. 단계는 적힌 차례로 한 트랜잭션에서 돈다 */
export const ERASURE_TARGETS: Readonly<Record<string, Readonly<Record<string, ErasureTarget>>>> = {
  'identity-svc': {
    // DrizzleSessionStore eraseAccount와 세션 끝내기(endIn)가 지우는 것과 같다
    account: {
      refKind: 'ACCOUNT',
      steps: [
        byAccount('account_provider'),
        del('session_create_key', `session_id in ${SESSIONS_OF}`),
        del('refresh_token_hash', `session_id in ${SESSIONS_OF}`),
        clear(
          'session',
          "terminated_at = coalesce(terminated_at, $2::timestamptz), terminated_reason = coalesce(terminated_reason, 'DELETE'), device_label = null",
          'account_id = any($1::uuid[]) and (terminated_at is null or device_label is not null)',
        ),
        byAccount('device'),
        byAccount('account_contact_ref'),
        byAccount('consent'),
        del('account_merge', 'primary_account_id = any($1::uuid[]) or primary_account_id in (select id from account where merged_into_account_id = any($1::uuid[]))'),
        clear(
          'account',
          `status = 'DELETED', deleted_at = coalesce(deleted_at, $2::timestamptz), nickname = null, nickname_key = null, email = null, email_verified = false, phone = null,
           member_code = null, saved_booker_name = null, saved_booker_phone = null, closure_reason = null, closure_started_at = null, closure_next_check_at = null`,
          `id = any($1::uuid[]) and (status <> 'DELETED' or num_nonnulls(nickname, nickname_key, email, phone, member_code, saved_booker_name, saved_booker_phone) > 0)`,
        ),
      ],
    },
    // DrizzleVerificationStore eraseAccount와 같다. 1년이 지나지 않은 처리 기록은 지우기 전에 보존 전용 표로 옮긴다
    verification: {
      refKind: 'ACCOUNT',
      steps: [
        {
          table: 'identity_verification',
          method: 'DELETE',
          apply: `with gone as (delete from identity_verification where account_id = any($1::uuid[]) returning account_id, source_record, verified_at),
                  kept as (
                    insert into retention.verification_record (account_id, source_record, verified_at, moved_at, delete_at)
                    select account_id, source_record, verified_at, $2::timestamptz, (verified_at at time zone 'UTC' + interval '1 year') at time zone 'UTC' from gone
                    where (verified_at at time zone 'UTC' + interval '1 year') at time zone 'UTC' > $2::timestamptz
                    on conflict (account_id) do nothing)
                  select account_id from gone`,
          pending: 'select count(*)::int as n from identity_verification where account_id = any($1::uuid[])',
        },
        del('verification_attempt', "account_id = any($1::uuid[]) and status <> 'UNDER_14'"),
      ],
    },
    'verification-record': { refKind: 'ACCOUNT', steps: [byAccount('retention.verification_record')] },
  },
  'core-svc': {
    // DrizzleReviewStore purgeAccountRows와 같다. 사진 파일은 review-image-cleanup이 DELETED 행을 보고 지운다
    review: {
      refKind: 'ACCOUNT',
      steps: [
        clear(
          'review',
          `status = 'DELETED', body = '', rating = null, content_fingerprint = null, author_display = '', notice = null, notice_until = null,
           account_id = id, basis_order_id = id, deleted_at = coalesce(deleted_at, $2::timestamptz), updated_at = $2::timestamptz`,
          'account_id = any($1::uuid[])',
        ),
        clear('review_image', "status = 'DELETED', deleted_at = coalesce(deleted_at, $2::timestamptz)", "account_id = any($1::uuid[]) and status <> 'DELETED'"),
      ],
    },
    wish: { refKind: 'ACCOUNT', steps: [byAccount('wish')] },
    'content-report': { refKind: 'ROW', steps: [byId('content_report')] },
    'notification-delivery': {
      refKind: 'PARTITION',
      steps: [{ table: 'notification_delivery', method: 'DROP_PARTITION', apply: '', pending: 'select count(*)::int as n from unnest($1::text[]) as p(name) where to_regclass(p.name) is not null' }],
    },
  },
  'payment-svc': {
    // PAYMENT_RETENTION_SPEC의 자식 → 부모 차례와 같다
    payment: { refKind: 'ROW', steps: [byId('payment_event', 'payment_id'), byId('payment_confirm_job', 'payment_id'), byId('payment_cancel', 'payment_id'), byId('payment')] },
  },
  'ticket-svc': {
    'transfer-withdrawal-run': { refKind: 'ROW', steps: [byId('transfer_withdrawal_run')] },
    'transfer-notice': { refKind: 'ROW', steps: [byId('transfer_notice')] },
  },
};

/** 파기 기록 하나(asyncapi DataErased) */
export interface ErasureRecord {
  eventKey: string;
  service: string;
  target: string;
  basis: ErasureBasis;
  refKind: ErasureRefKind;
  refs: string[];
  tables: { table: string; method: ErasureMethod }[];
  erasedAt: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function erasureTarget(service: string, target: string): ErasureTarget {
  const targets = Object.hasOwn(ERASURE_TARGETS, service) ? ERASURE_TARGETS[service]! : {};
  if (!Object.hasOwn(targets, target)) throw new RangeError('다시 지울 수 있는 대상 목록에 없다');
  return targets[target]!;
}

/** 목록에 있는 대상이고 ID 꼴이 맞는지 본다. 오류 글에 ID를 넣지 않는다 */
export function checkErasure(r: Pick<ErasureRecord, 'service' | 'target' | 'refKind' | 'refs'>): ErasureTarget {
  const target = erasureTarget(r.service, r.target);
  if (r.refKind !== target.refKind) throw new RangeError(`${r.service} ${r.target}의 ID 종류가 다르다`);
  if (r.refs.length === 0 || r.refs.length > ERASURE_REFS_PER_RECORD) throw new RangeError(`기록 하나의 ID는 1~${ERASURE_REFS_PER_RECORD}개다`);
  const parents = target.steps.map((s) => s.table);
  const shape = target.refKind === 'PARTITION' ? (ref: string) => parents.some((p) => new RegExp(`^${p}_p[0-9]{6}$`).test(ref)) : (ref: string) => UUID.test(ref);
  if (!r.refs.every(shape)) throw new RangeError(`${r.service} ${r.target}의 ID 꼴이 틀렸다`);
  return target;
}

export interface ErasureInput {
  service: string;
  target: string;
  basis: ErasureBasis;
  refs: readonly string[];
  erasedAt: number;
}

/** 같은 파기를 다시 적어도 같은 값이 되는 중복 제거 키(파티션처럼 지우기 전에 적는 파기에 쓴다) */
function stableKey(parts: readonly string[]): string {
  const h = createHash('sha256').update(parts.join('\0')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** 파기 기록을 사건으로 만든다. ID가 많으면 나눈다 */
export function erasureRecords(clock: Clock, i: ErasureInput): ErasureRecord[] {
  const refs = [...new Set(i.refs.map((r) => r.toLowerCase()))];
  const out: ErasureRecord[] = [];
  for (let at = 0; at < refs.length; at += ERASURE_REFS_PER_RECORD) {
    const part = refs.slice(at, at + ERASURE_REFS_PER_RECORD);
    const { refKind, steps } = erasureTarget(i.service, i.target);
    const record: ErasureRecord = {
      eventKey: refKind === 'PARTITION' ? stableKey([i.service, i.target, ...part]) : uuidv7(clock),
      service: i.service,
      target: i.target,
      basis: i.basis,
      refKind,
      refs: part,
      tables: steps.map(({ table, method }) => ({ table, method })),
      erasedAt: new Date(i.erasedAt).toISOString(),
    };
    checkErasure(record);
    out.push(record);
  }
  return out;
}

const messageOf = (r: ErasureRecord): OutboxMessage => ({ topic: DATA_ERASED_TOPIC, key: `${r.service}:${r.target}`, payload: Buffer.from(JSON.stringify(r), 'utf8') });

/** 지우기와 같은 트랜잭션에서 파기 기록을 Outbox에 적는다. 지운 것이 없으면(refs가 비면) 적지 않는다 */
export async function recordErasure(tx: DbTransaction, clock: Clock, i: ErasureInput): Promise<void> {
  await writeOutbox(tx, clock, erasureRecords(clock, i).map(messageOf));
}

const params = (text: string, refs: readonly string[], erasedAt: string): unknown[] => (text.includes('$2') ? [refs, erasedAt] : [refs]);

/** 기록대로라면 없어야 하는데 남아 있는 행(또는 파티션) 수. 아무것도 바꾸지 않는다 */
export async function countUnerased(database: Database, r: ErasureRecord): Promise<number> {
  const target = checkErasure(r);
  let n = 0;
  for (const s of target.steps) {
    const { rows } = await database.pool.query<{ n: number }>(s.pending, [r.refs]);
    n += Number(rows[0]?.n);
  }
  if (!Number.isSafeInteger(n)) throw new Error('남은 행 수를 읽지 못했다');
  return n;
}

/**
 * 기록 하나를 다시 적용하고 바꾼 행(또는 파티션) 수를 돌려준다. 이미 지워졌으면 0이다(여러 번 돌려도 같다).
 * 한 기록이 한 트랜잭션이라 중간에 실패하면 그 기록은 통째로 되돌아간다.
 */
export async function reapplyErasure(database: Database, r: ErasureRecord): Promise<number> {
  const target = checkErasure(r);
  const client = await database.pool.connect();
  let changed = 0;
  try {
    await client.query('begin');
    for (const s of target.steps) {
      if (s.method !== 'DROP_PARTITION') {
        changed += (await client.query(s.apply, params(s.apply, r.refs, r.erasedAt))).rowCount ?? 0;
        continue;
      }
      for (const name of r.refs) {
        const { rows } = await client.query<{ attached: boolean; parent: boolean }>(
          `select c.relispartition as attached, exists (select 1 from pg_inherits i where i.inhrelid = c.oid and i.inhparent = $2::regclass) as parent
           from pg_class c where c.oid = to_regclass($1) and c.relkind = 'r'`,
          [name, s.table],
        );
        const found = rows[0];
        if (!found) continue;
        if (found.attached && !found.parent) throw new Error(`${name}은 ${s.table}의 파티션이 아니다`);
        // 이름은 checkErasure가 '부모_pYYYYMM' 꼴만 통과시킨다
        if (found.attached) await client.query(`alter table ${s.table} detach partition ${name}`);
        await client.query(`drop table ${name}`);
        changed += 1;
      }
    }
    await client.query('commit');
    return changed;
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** 붙은 DB가 그 서비스의 것인지 표 이름으로 본다. 없는 표를 돌려준다 */
export async function missingErasureTables(database: Database, service: string): Promise<string[]> {
  const targets = Object.hasOwn(ERASURE_TARGETS, service) ? Object.values(ERASURE_TARGETS[service]!) : [];
  if (targets.length === 0) throw new RangeError('다시 지울 수 있는 서비스가 아니다');
  const tables = [...new Set(targets.flatMap((t) => t.steps.map((s) => s.table)))];
  const { rows } = await database.pool.query<{ name: string }>('select t.name from unnest($1::text[]) as t(name) where to_regclass(t.name) is null', [tables]);
  return rows.map((r) => r.name);
}
