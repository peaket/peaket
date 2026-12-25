// ops-svc 실제 PostgreSQL 18 통합 시험(GAT-110 첫 몫, R-552).
// 0000 마이그레이션 적용·재적용, ops_command·command_event·command_approval·audit_chain 저장소,
// 2인 승인·요청자≠승인자, 감사 해시 체인, CS REFUND_FAILED 열린 건 멱등을 실제 DB에서 본다.
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDatabase, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AuditCheckpointService, DrizzleAuditChain, DrizzleAuditCheckpointStore, auditHash, auditRecordFromJson } from '../src/modules/audit/index.js';
import { DrizzleCsCaseStore, ReceiveCaseRequested } from '../src/modules/cases/index.js';
import {
  APPROVAL_TTL_MS,
  CreateCommand,
  DecideCommand,
  DrizzleCommandStore,
  GetCommand,
  ListCommands,
} from '../src/modules/commands/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-11-14T01:00:00.000Z');
const REQUESTER = '0193a000-0000-7000-8000-000000000001';
const APPROVER = '0193a000-0000-7000-8000-000000000002';

let container: PostgresContainer | undefined;
let url = '';
let db: Database;
let admin: pg.Client;
let store: DrizzleCommandStore;
let create: CreateCommand;
let decide: DecideCommand;
let get: GetCommand;
let list: ListCommands;
let cases: DrizzleCsCaseStore;
let receiveCase: ReceiveCaseRequested;
let auditService: AuditCheckpointService;

beforeAll(async () => {
  container = await startPostgres();
  url = container.url;
  await migrateOps(url);
  db = createDatabase({ url, applicationName: 'ops-svc-it' });
  admin = new pg.Client({ connectionString: url });
  await admin.connect();
  store = new DrizzleCommandStore(db);
  create = new CreateCommand(store);
  decide = new DecideCommand(store);
  get = new GetCommand(store);
  list = new ListCommands(store);
  cases = new DrizzleCsCaseStore(db);
  receiveCase = new ReceiveCaseRequested(cases);
  auditService = new AuditCheckpointService(new DrizzleAuditCheckpointStore(db), new DrizzleAuditChain(db), () => NOW);
});

afterAll(async () => {
  await admin?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  container?.stop();
});

const q = <R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params?: unknown[]) => admin.query<R>(text, params);
const count = async (text: string, params: unknown[] = []): Promise<number> => Number((await q<{ n: string }>(text, params)).rows[0]!.n);
const COMMANDER_TYPES = ['BOT_LEVEL', 'DEGRADED_MODE', 'KILL_SWITCH', 'SALE_STOP', 'SALE_RESUME', 'AUTOMATION_STOP'];
/** 명령 3·5는 openapi Command.params의 칸만 받는다(ADR-0340 결정 9). 그 밖의 유형은 열린 객체다 */
// 명령 8도 F-02-5부터 칸을 닫는다({service, level}, ADR-0365 결정 13)
const PARAMS: Record<string, Record<string, unknown>> = { BOT_LEVEL: { level: 'STANDARD' }, KILL_SWITCH: { scope: 'PLATFORM' }, LOG_LEVEL: { service: 'queue-svc', level: 'DEBUG' } };
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** 키 차례에 흔들리지 않는 JSON의 SHA-256(감사 기록에 실린 dry-run 지문과 견준다) */
const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted) : v !== null && typeof v === 'object' ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v;
const digest = (v: unknown): string => createHash('sha256').update(JSON.stringify(sorted(v))).digest('hex');
const commandInput = (type: 'LOG_LEVEL' | 'BOT_LEVEL' | 'DEGRADED_MODE' | 'KILL_SWITCH' | 'SCALE_CHANGE', over: Record<string, unknown> = {}) => ({
  type,
  reason: '장애 대응',
  params: PARAMS[type] ?? {},
  requestedBy: REQUESTER,
  requestedRole: COMMANDER_TYPES.includes(type) ? 'commander' : 'operator',
  nowMs: NOW,
  ...over,
});

describe('0000 마이그레이션과 표 모양', () => {
  test('GAT110_0000_마이그레이션은_재적용해도_같고_명령·승인·감사·CS_표를_만든다', async () => {
    const tables = async () =>
      (await q<{ relname: string }>("select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by relname")).rows.map((r) => r.relname);
    const before = await tables();
    expect(before).toEqual(expect.arrayContaining(['ops_command', 'command_event', 'command_approval', 'audit_chain', 'audit_chain_head', 'audit_checkpoint', 'cs_case']));
    const auditColumns = await q<{ column_name: string }>("select column_name from information_schema.columns where table_schema = 'public' and table_name = 'audit_chain'");
    expect(auditColumns.rows.map((r) => r.column_name)).toEqual(expect.arrayContaining(['record_json', 'prev_hash']));

    await migrateOps(url);
    await migrateOps(url);
    expect(await tables()).toEqual(before);
    // BAT-420(2026-11-17): 수를 고정하지 않는다. 두 번 다시 돌려도 migrations/의 파일마다 한 행이고, 목록 끝은 0015(파트너 행 보안) 이후다
    const applied = (await q<{ name: string }>('select name from peaket_migration order by name')).rows.map((r) => r.name);
    expect(applied).toEqual(readdirSync(fileURLToPath(new URL('../migrations', import.meta.url))).filter((n) => n.endsWith('.sql')).sort());
    expect(applied).toContain('0015_event_cancellation_partner_rls.sql');
    expect(applied.at(-1)! >= '0015_').toBe(true);
    const typeCheck = await q<{ def: string }>("select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'ops_command_type_check'");
    expect(typeCheck.rows[0]?.def).toContain("'EVENT_CANCEL'");
    expect(typeCheck.rows[0]?.def).toContain("'SCALE_CHANGE'");
    const stateCheck = await q<{ def: string }>("select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'ops_command_state_check'");
    expect(stateCheck.rows[0]?.def).toContain("'SUCCEEDED'");
  });

  test('GAT110_0000_제약과_CS_열린_건_부분_유일_색인을_실제_DB에_건다', async () => {
    const checks = await q<{ conname: string }>(
      "select conname from pg_constraint where conrelid in ('public.ops_command'::regclass, 'public.command_approval'::regclass, 'public.cs_case'::regclass, 'public.audit_chain_head'::regclass) and contype = 'c' order by conname",
    );
    expect(checks.rows.map((r) => r.conname)).toEqual(
      expect.arrayContaining(['audit_chain_head_one', 'command_approval_decision_check', 'cs_case_status_check', 'ops_command_state_check', 'ops_command_type_check']),
    );

    const idx = await q<{ indexdef: string }>("select indexdef from pg_indexes where schemaname = 'public' and tablename = 'cs_case' and indexname = 'cs_case_open_split_key'");
    expect(idx.rows).toHaveLength(1);
    // F-07-8 J-T23 ③: 대사 풀린 결제마다 다른 건을 열어야 해 SETTLEMENT_ADJUSTMENT_SUGGESTED만 (종류, 대상) 유일에서 뺀다.
    // 중복은 cs_case_request.event_key가 막는다(0033).
    expect(idx.rows[0]!.indexdef).toContain("status <> 'RESOLVED'::text");
    expect(idx.rows[0]!.indexdef).toContain("kind <> 'SETTLEMENT_ADJUSTMENT_SUGGESTED'::text");
    // 공제 차액은 같은 취소의 환급 실패와 따로 연다(R-T38 ④, 0123)
    expect(idx.rows[0]!.indexdef).toContain("category <> 'DEDUCTION_GAP'::text");

    const head = await q<{ last_seq: string; last_hash: string }>("select last_seq, encode(last_hash, 'hex') as last_hash from audit_chain_head where id = 1");
    expect(head.rows).toEqual([{ last_seq: '0', last_hash: '' }]);

    const cid = randomUUID();
    await q("insert into ops_command (id, type, state, reason, params, requested_by, requested_role, created_at, updated_at) values ($1, 'LOG_LEVEL', 'APPROVED', 'x', '{}', 'r', 'operator', now(), now())", [cid]);
    await expect(q("update ops_command set state = 'BROKEN' where id = $1", [cid])).rejects.toThrow(/ops_command_state_check/);
    await expect(
      q("insert into ops_command (id, type, state, reason, params, requested_by, requested_role, created_at, updated_at) values ($1, 'NOPE', 'APPROVED', 'x', '{}', 'r', 'operator', now(), now())", [randomUUID()]),
    ).rejects.toThrow(/ops_command_type_check/);
    await expect(
      q("insert into command_approval (command_id, approver_ref, approver_role, decision, decided_at) values ($1, 'a', 'operator', 'MAYBE', now())", [cid]),
    ).rejects.toThrow(/command_approval_decision_check/);
    await expect(q("insert into audit_chain_head (id, last_seq, last_hash) values (2, 0, ''::bytea)")).rejects.toThrow(/audit_chain_head_one/);

    await q("insert into command_event (command_id, seq, type, actor_ref, actor_role, reason, created_at) values ($1, 1, 'CREATED', 'a', 'operator', 'x', now())", [cid]);
    await expect(
      q("insert into command_event (command_id, seq, type, actor_ref, actor_role, reason, created_at) values ($1, 1, 'CREATED', 'a', 'operator', 'x', now())", [cid]),
    ).rejects.toThrow(/command_event_pkey/);
  });
});

describe('운영 명령 저장소와 감사 해시 체인', () => {
  test('GAT110_2인_명령은_PENDING_APPROVAL·10분_기한·사건_3개·감사_1개를_남기고_사람_칸은_가명_참조다', async () => {
    const command = await create.execute(commandInput('BOT_LEVEL', { reason: '봇 급증', params: { level: 'AGGRESSIVE' } }));
    expect(command.state).toBe('PENDING_APPROVAL');
    expect(command.approvalExpiresAtMs).toBe(NOW + APPROVAL_TTL_MS);

    const row = await q<{ state: string; approval_expires_at: Date; requested_by: string; requested_role: string }>(
      'select state, approval_expires_at, requested_by, requested_role from ops_command where id = $1',
      [command.commandId],
    );
    expect(row.rows[0]!.state).toBe('PENDING_APPROVAL');
    expect(row.rows[0]!.approval_expires_at.getTime()).toBe(NOW + APPROVAL_TTL_MS);
    // 사람 칸은 기록마다 새 가명 참조(UUIDv4)이고 관리 계정 ID는 대응 표에만 있다(ADR-0340 결정 8, docs/data.md command_event.actor_ref)
    const ref = row.rows[0]!.requested_by;
    expect(ref).toMatch(UUID_V4);
    expect(ref).not.toBe(REQUESTER);
    expect(row.rows[0]!.requested_role).toBe('commander');

    // 요청 한 행위의 CREATED·DRY_RUN·첫 상태 사건이 같은 참조다(control-tower §4 T1·T2·T4)
    const events = await q<{ seq: number; type: string; actor_ref: string; actor_role: string; has_dry_run: boolean }>(
      'select seq, type, actor_ref, actor_role, dry_run is not null as has_dry_run from command_event where command_id = $1 order by seq',
      [command.commandId],
    );
    expect(events.rows).toEqual([
      { seq: 1, type: 'CREATED', actor_ref: ref, actor_role: 'commander', has_dry_run: false },
      { seq: 2, type: 'DRY_RUN', actor_ref: ref, actor_role: 'commander', has_dry_run: true },
      { seq: 3, type: 'PENDING_APPROVAL', actor_ref: ref, actor_role: 'commander', has_dry_run: false },
    ]);
    const actors = await q<{ actor_ref: string; round: number; side: string; admin_account_id: string }>(
      'select actor_ref::text as actor_ref, round, side, admin_account_id::text as admin_account_id from command_actor where command_id = $1',
      [command.commandId],
    );
    expect(actors.rows).toEqual([{ actor_ref: ref, round: 0, side: 'REQUESTER', admin_account_id: REQUESTER }]);

    const audit = await q<{ seq: string; record_type: string; record_id: string; hash: string; mac: Buffer | null; salt_len: number; record_json: unknown }>(
      "select seq, record_type, record_id, encode(record_sha256, 'hex') as hash, mac, octet_length(leaf_salt) as salt_len, record_json from audit_chain where record_id = $1 order by seq",
      [command.commandId],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({ record_type: 'COMMAND_CREATED', record_id: command.commandId, mac: null, salt_len: 32 });
    const record = auditRecordFromJson(audit.rows[0]!.record_json)!;
    const [dry] = (await q<{ dry_run: unknown }>("select dry_run from command_event where command_id = $1 and type = 'DRY_RUN'", [command.commandId])).rows;
    expect(record.payload).toEqual({ type: 'BOT_LEVEL', state: 'PENDING_APPROVAL', requestedBy: ref, requestedRole: 'commander', reason: '봇 급증', dryRunSha256: digest(dry!.dry_run) });
    expect(JSON.stringify(audit.rows[0]!.record_json)).not.toContain(REQUESTER);
    expect(audit.rows[0]!.hash).toBe(auditHash('', { ...record, nowMs: NOW }));

    const head = await q<{ last_seq: string; hash: string }>("select last_seq, encode(last_hash, 'hex') as hash from audit_chain_head where id = 1");
    expect(head.rows[0]).toEqual({ last_seq: audit.rows[0]!.seq, hash: audit.rows[0]!.hash });
  });

  test('GAT110_요청자_본인은_승인하지_못하고_다른_계정_승인은_APPROVED·사건·감사를_남긴다', async () => {
    const command = await create.execute(commandInput('BOT_LEVEL'));
    await expect(decide.approve({ commandId: command.commandId, approverRef: REQUESTER, approverRole: 'commander', nowMs: NOW + 1 })).rejects.toMatchObject({ status: 403 });
    expect(await count('select count(*) as n from command_approval where command_id = $1', [command.commandId])).toBe(0);
    expect(await count("select count(*) as n from command_actor where command_id = $1 and side = 'APPROVER'", [command.commandId])).toBe(0);

    const approved = await decide.approve({ commandId: command.commandId, approverRef: APPROVER, approverRole: 'commander', nowMs: NOW + 1 });
    expect(approved.state).toBe('APPROVED');
    expect(approved.approvalExpiresAtMs).toBeUndefined();
    // 응답의 approvals는 대응 표로 푼 관리 계정이다(ADR-0340 결정 8)
    expect((await get.execute(command.commandId)).approvals).toEqual([APPROVER]);

    const approval = await q<{ approver_ref: string; approver_role: string; decision: string; reason: string | null; round: number }>(
      'select approver_ref, approver_role, decision, reason, round from command_approval where command_id = $1',
      [command.commandId],
    );
    expect(approval.rows).toHaveLength(1);
    const approverRef = approval.rows[0]!.approver_ref;
    expect(approverRef).toMatch(UUID_V4);
    expect(approverRef).not.toBe(APPROVER);
    expect(approval.rows[0]).toEqual({ approver_ref: approverRef, approver_role: 'commander', decision: 'APPROVED', reason: null, round: 0 });
    const mapped = await q<{ side: string; admin_account_id: string }>('select side, admin_account_id::text as admin_account_id from command_actor where actor_ref = $1::uuid', [approverRef]);
    expect(mapped.rows).toEqual([{ side: 'APPROVER', admin_account_id: APPROVER }]);

    const requesterRef = (await q<{ requested_by: string }>('select requested_by from ops_command where id = $1', [command.commandId])).rows[0]!.requested_by;
    const events = await q<{ seq: number; type: string; actor_ref: string }>('select seq, type, actor_ref from command_event where command_id = $1 order by seq', [command.commandId]);
    expect(events.rows).toEqual([
      { seq: 1, type: 'CREATED', actor_ref: requesterRef },
      { seq: 2, type: 'DRY_RUN', actor_ref: requesterRef },
      { seq: 3, type: 'PENDING_APPROVAL', actor_ref: requesterRef },
      { seq: 4, type: 'APPROVED', actor_ref: approverRef },
    ]);

    const audit = await q<{ seq: string; hash: string }>("select seq, encode(record_sha256, 'hex') as hash from audit_chain where record_id = $1 order by seq", [command.commandId]);
    expect(audit.rows).toHaveLength(2);
    expect(audit.rows[1]!.hash).toBe(
      auditHash(audit.rows[0]!.hash, {
        recordType: 'COMMAND_APPROVED',
        recordId: command.commandId,
        payload: { decision: 'APPROVED', approverRef, approverRole: 'commander' },
        nowMs: NOW + 1,
      }),
    );
    const head = await q<{ last_seq: string; hash: string }>("select last_seq, encode(last_hash, 'hex') as hash from audit_chain_head where id = 1");
    expect(head.rows[0]).toEqual({ last_seq: audit.rows[1]!.seq, hash: audit.rows[1]!.hash });
  });

  test('GAT110_거부는_REJECTED와_사유를_남기고_다시_승인할_수_없다', async () => {
    const command = await create.execute(commandInput('DEGRADED_MODE'));
    const rejected = await decide.reject({ commandId: command.commandId, approverRef: APPROVER, approverRole: 'commander', reason: '근거 부족', nowMs: NOW + 2 });
    expect(rejected.state).toBe('REJECTED');

    const approval = await q<{ decision: string; reason: string | null }>('select decision, reason from command_approval where command_id = $1', [command.commandId]);
    expect(approval.rows).toEqual([{ decision: 'REJECTED', reason: '근거 부족' }]);
    const row = await q<{ approval_expires_at: Date | null }>('select approval_expires_at from ops_command where id = $1', [command.commandId]);
    expect(row.rows[0]!.approval_expires_at).toBeNull();

    await expect(decide.approve({ commandId: command.commandId, approverRef: APPROVER, approverRole: 'commander', nowMs: NOW + 3 })).rejects.toMatchObject({ status: 409 });
  });

  test('GAT110_1인·즉시_명령은_승인_대기_없이_APPROVED이고_승인할_수_없다', async () => {
    const one = await create.execute(commandInput('LOG_LEVEL'));
    const none = await create.execute(commandInput('KILL_SWITCH'));
    expect(one.state).toBe('APPROVED');
    expect(none.state).toBe('APPROVED');
    expect(one.approvalExpiresAtMs).toBeUndefined();

    const row = await q<{ approval_expires_at: Date | null }>('select approval_expires_at from ops_command where id = $1', [one.commandId]);
    expect(row.rows[0]!.approval_expires_at).toBeNull();
    await expect(decide.approve({ commandId: one.commandId, approverRef: APPROVER, approverRole: 'commander', nowMs: NOW + 1 })).rejects.toMatchObject({ status: 409 });
  });

  test('GAT110_목록은_유형·상태·회차로_거르고_커서로_나누며_상세는_params를_싣는다', async () => {
    const eventId = randomUUID();
    // 칸이 열린 1인 명령으로 회차를 건다(명령 8은 F-02-5부터 칸이 닫혀 eventId를 받지 않는다, ADR-0365 결정 13)
    const a = await create.execute(commandInput('SCALE_CHANGE', { params: { eventId }, nowMs: NOW + 10 }));
    // 명령 5(BOT_LEVEL)는 eventId 칸이 없다(ADR-0340 결정 9). 열린 객체인 DEGRADED_MODE로 회차를 건다
    const b = await create.execute(commandInput('DEGRADED_MODE', { params: { eventId }, nowMs: NOW + 11 }));

    const page1 = await list.execute({ eventId, limit: 1 });
    expect(page1.items).toHaveLength(1);
    expect(page1.nextCursor).toBeTruthy();
    const page2 = await list.execute({ eventId, limit: 1, cursor: page1.nextCursor! });
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0]!.commandId).not.toBe(page1.items[0]!.commandId);
    expect([page1.items[0]!.commandId, page2.items[0]!.commandId]).toEqual([b.commandId, a.commandId]);

    expect((await list.execute({ eventId, type: 'DEGRADED_MODE', limit: 10 })).items.map((c) => c.commandId)).toEqual([b.commandId]);
    expect((await list.execute({ eventId, states: ['APPROVED'], limit: 10 })).items.map((c) => c.commandId)).toEqual([a.commandId]);

    expect((await get.execute(a.commandId)).params).toEqual({ eventId });
    await expect(get.execute(randomUUID())).rejects.toMatchObject({ status: 404 });
  });

  test('GAT110_동시_접수도_감사_체인_seq와_머리가_어긋나지_않는다', async () => {
    const before = await q<{ last_seq: string }>('select last_seq from audit_chain_head where id = 1');
    const start = Number(before.rows[0]!.last_seq);
    const created = await Promise.all(Array.from({ length: 5 }, (_, i) => create.execute(commandInput('LOG_LEVEL', { reason: `동시 ${i}`, nowMs: NOW + 20 + i }))));

    const rows = await q<{ seq: string; hash: string }>("select seq, encode(record_sha256, 'hex') as hash from audit_chain order by seq");
    expect(rows.rows).toHaveLength(start + created.length);
    expect(rows.rows.map((r) => Number(r.seq))).toEqual(Array.from({ length: start + created.length }, (_, i) => i + 1));

    const head = await q<{ last_seq: string; hash: string }>("select last_seq, encode(last_hash, 'hex') as hash from audit_chain_head where id = 1");
    expect(head.rows[0]).toEqual({ last_seq: String(rows.rows.length), hash: rows.rows.at(-1)!.hash });
  });
});

describe('감사 체인 원본·연쇄 검증(B3-H03)', () => {
  test('B3H03_정상_체크포인트는_record_json과_prev_hash를_다시_계산해_valid_true다', async () => {
    const command = await create.execute(commandInput('LOG_LEVEL', { reason: '정상 기록', nowMs: NOW + 100 }));
    const cp = await auditService.create({ reason: '정상 검증', actorRef: APPROVER });
    expect(await auditService.verify(cp.checkpointId)).toMatchObject({ valid: true, rootValid: true, prevValid: true });
    const row = await q<{ record_json: unknown; prev_hash: string }>("select record_json, encode(prev_hash, 'hex') as prev_hash from audit_chain where record_id = $1", [command.commandId]);
    expect(row.rows[0]!.record_json).toMatchObject({ recordType: 'COMMAND_CREATED', recordId: command.commandId });
    expect(row.rows[0]!.prev_hash).toHaveLength(64);
  });

  test('B3H03_record_json을_바꾸면_해시_재계산이_실패해_valid_false다', async () => {
    const command = await create.execute(commandInput('LOG_LEVEL', { reason: 'record_json 변조', nowMs: NOW + 110 }));
    const cp = await auditService.create({ reason: 'record_json 변조 검증', actorRef: APPROVER });
    await q("update audit_chain set record_json = jsonb_set(record_json, '{payload,reason}', '\"tampered\"') where record_id = $1", [command.commandId]);
    expect(await auditService.verify(cp.checkpointId)).toMatchObject({ valid: false, rootValid: false });
  });

  test('B3H03_ops_command_reason을_바꾸면_원본_대조가_실패해_valid_false다', async () => {
    const command = await create.execute(commandInput('LOG_LEVEL', { reason: '원본 사유', nowMs: NOW + 120 }));
    const cp = await auditService.create({ reason: '원본 변조 검증', actorRef: APPROVER });
    await q('update ops_command set reason = $2 where id = $1', [command.commandId, '바뀐 사유']);
    expect(await auditService.verify(cp.checkpointId)).toMatchObject({ valid: false, rootValid: false });
  });

  test('B3H03_command_event_actor_ref를_바꾸면_원본_대조가_실패해_valid_false다', async () => {
    const command = await create.execute(commandInput('LOG_LEVEL', { reason: '사건 행위자 변조', nowMs: NOW + 125 }));
    const cp = await auditService.create({ reason: '사건 행위자 변조 검증', actorRef: APPROVER });
    await q("update command_event set actor_ref = 'tampered' where command_id = $1 and seq = 1", [command.commandId]);
    expect(await auditService.verify(cp.checkpointId)).toMatchObject({ valid: false, rootValid: false });
  });

  test('B3H03_prev_hash_연쇄를_끊으면_valid_false다', async () => {
    const command = await create.execute(commandInput('LOG_LEVEL', { reason: '연쇄 변조', nowMs: NOW + 130 }));
    const cp = await auditService.create({ reason: '연쇄 변조 검증', actorRef: APPROVER });
    const [row] = (await q<{ seq: string }>('select seq from audit_chain where record_id = $1', [command.commandId])).rows;
    await q("update audit_chain set prev_hash = decode(repeat('00', 32), 'hex') where seq = $1", [row!.seq]);
    expect(await auditService.verify(cp.checkpointId)).toMatchObject({ valid: false, rootValid: false });
  });
});

describe('CS 처리함 REFUND_FAILED', () => {
  // F-06-2 시험 이의 판단(시험 담당 lane3-f062-test, 2026-11-23): 해결된 건의 같은 eventKey는 새 건 0이다(R-T48 ②, ADR-0364 결정 4, data.md cs_case_request).
  // 해결 뒤 새 건은 다른 eventKey(새 사건)일 때다(열린 건에서만 (종류, 대상)이 하나, data.md cs_case.status)
  test('GAT110_REFUND_FAILED는_같은_대상이면_열린_건_하나이고_RESOLVED_뒤_같은_eventKey는_새_건이_없고_새_사건은_새_건이다 R-T48 ②', async () => {
    const target = `cancel-${randomUUID()}`;
    const payload = { eventKey: randomUUID(), kind: 'REFUND_FAILED' as const, sourceId: target, category: 'REFUND', createdAt: new Date(NOW).toISOString() };

    const a = await receiveCase.handle(payload, NOW);
    const b = await receiveCase.handle({ ...payload, eventKey: randomUUID() }, NOW + 1);
    expect(a.accepted).toBe(true);
    expect(b.accepted).toBe(true);
    expect(b.case!.caseId).toBe(a.case!.caseId);
    expect(await count('select count(*) as n from cs_case where kind = $1 and target_ref = $2', ['REFUND_FAILED', target])).toBe(1);

    await q("update cs_case set status = 'RESOLVED', updated_at = now() where id = $1", [a.case!.caseId]);
    const replay = await receiveCase.handle(payload, NOW + 2);
    expect([replay.result, replay.case!.caseId]).toEqual(['duplicate', a.case!.caseId]);
    expect(await count('select count(*) as n from cs_case where kind = $1 and target_ref = $2', ['REFUND_FAILED', target])).toBe(1);
    const c = await receiveCase.handle({ ...payload, eventKey: randomUUID() }, NOW + 2);
    expect(c.case!.caseId).not.toBe(a.case!.caseId);
    expect(await count('select count(*) as n from cs_case where kind = $1 and target_ref = $2', ['REFUND_FAILED', target])).toBe(2);

    // 받지 않는 종류: 원천이 없어 받지 않는 종류(UNKNOWN_PAYMENT). asyncapi 열거의 종류는 이제 모두 받는다
    const report = await receiveCase.handle({ ...payload, kind: 'UNKNOWN_PAYMENT' }, NOW + 3);
    expect(report.accepted).toBe(false);
    expect(await count('select count(*) as n from cs_case where kind = $1 and target_ref = $2', ['UNKNOWN_PAYMENT', target])).toBe(0);

    const otherKind = await cases.open({ caseId: randomUUID(), kind: 'INQUIRY', targetRef: target, nowMs: NOW + 4 });
    expect(otherKind.caseId).not.toBe(c.case!.caseId);
  });

  test('GAT110_CS_제약은_잘못된_상태와_같은_열린_건_직접_쓰기를_막는다', async () => {
    const target = `cancel-${randomUUID()}`;
    const id = randomUUID();
    await expect(
      q("insert into cs_case (id, kind, target_ref, status, created_at, updated_at) values ($1, 'REFUND_FAILED', $2, 'OPEN', now(), now())", [id, target]),
    ).resolves.toBeDefined();
    await expect(
      q("insert into cs_case (id, kind, target_ref, status, created_at, updated_at) values ($1, 'REFUND_FAILED', $2, 'OPEN', now(), now())", [randomUUID(), target]),
    ).rejects.toThrow(/cs_case_open_split_key/);
    await expect(
      q("insert into cs_case (id, kind, target_ref, status, created_at, updated_at) values ($1, 'REFUND_FAILED', $2, 'BROKEN', now(), now())", [randomUUID(), `cancel-${randomUUID()}`]),
    ).rejects.toThrow(/cs_case_status_check/);
  });
});
