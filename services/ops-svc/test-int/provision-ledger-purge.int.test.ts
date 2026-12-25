// 기관 제공 대장의 보존 끝 파기(ops 0086, FR-034, control-tower 14.2.7)를 실제 PostgreSQL 18에서 본다.
// 제출은 진짜 저장소(DrizzleComplianceRecords)로 남기고, 파기는 운영과 같은 로그인 역할(ops_audit_purge_login 멤버)로 붙어 돈다.
import { randomUUID } from 'node:crypto';
import { createDatabase, DATA_ERASED_TOPIC, type Database, systemClock } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { anyRef, erasureFunctionAttempts, erasureFunctionRow, EXPECTED_ERASURE_ATTEMPTS } from '../../../packages/platform/test-int/erasure-function.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzleAuditChain } from '../src/modules/audit/index.js';
import { PROVISION_LEDGER_PURGE_RECORD_TYPE, ProvisionLedgerPurger, retainUntilOf } from '../src/modules/compliance/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const SUBMITTED = Date.parse('2026-12-25T01:00:00.000Z');
const RECIPIENT = '서울경찰청 사이버수사과';

let container: PostgresContainer | undefined;
let superDb: Database;
let purgeDb: Database;
let admin: pg.Client;
let app: pg.Client;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  await admin.query("CREATE ROLE it_purge LOGIN PASSWORD 'it-purge' IN ROLE ops_audit_purge_login");
  await admin.query("CREATE ROLE it_app LOGIN PASSWORD 'it-app' IN ROLE ops_app");
  superDb = createDatabase({ url: container.url, applicationName: 'ops-svc-ledger-purge-it' });
  purgeDb = createDatabase({ url: container.urlFor('it_purge', 'it-purge'), applicationName: 'ops-svc-ledger-purge-it-job' });
  app = new pg.Client({ connectionString: container.urlFor('it_app', 'it-app') });
  await app.connect();
});
afterAll(async () => {
  await app?.end().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  await purgeDb?.close().catch(() => undefined);
  await superDb?.close().catch(() => undefined);
  container?.stop();
});
beforeEach(async () => {
  await admin.query('delete from retention_hold');
  await admin.query('delete from provision_ledger');
  await admin.query('delete from admin_data_access_purge_run');
});

/** 그 줄의 자료 요청에 보전 표시를 건다(원장이 원본이다) */
const hold = (id: string) =>
  app.query(
    "insert into retention_hold (id, target_kind, target_id, reason, document_ref, note, status, created_by, created_at, updated_at, version, idempotency_key, request_hash) select gen_random_uuid(), 'DATA_REQUEST', request_id, 'DISPUTE', 'a', 'b', 'ACTIVE', gen_random_uuid(), now(), now(), 1, gen_random_uuid(), 'h' from provision_ledger where id = $1",
    [id],
  );
async function ledger(kind: 'CDR' | 'SUBSCRIBER' | 'REPORT', held = false): Promise<string> {
  const id = randomUUID();
  const retain = retainUntilOf(kind, SUBMITTED);
  await app.query(
    'insert into provision_ledger (id, request_id, submitted_at, recipient, channel, file_sha256, retain_until, created_at) values ($1, $2, $3, $4, $5, $6, $7, $3)',
    [id, randomUUID(), new Date(SUBMITTED), RECIPIENT, '암호화 파일 직접 전달', Buffer.alloc(32, 7), retain === undefined ? null : new Date(retain)],
  );
  if (held) await hold(id);
  return id;
}
const left = async () => (await admin.query('select id::text as id from provision_ledger')).rows.map((r: { id: string }) => r.id).sort();
const run = (nowMs: number, dryRun = false, o: ConstructorParameters<typeof ProvisionLedgerPurger>[1] = {}) =>
  new ProvisionLedgerPurger(purgeDb, { setRole: true, ...o }).run({ nowMs, runId: randomUUID(), batchId: randomUUID(), dryRun });
const chained = async (id: string) => (await new DrizzleAuditChain(superDb).entriesBetween(1, 1_000_000)).filter((e) => e.record?.recordType === PROVISION_LEDGER_PURGE_RECORD_TYPE && e.record.recordId === id);

describe('기관 제공 대장 보존 끝 파기(PostgreSQL)', () => {
  test('[ASVS v5.0.0-13.2.2] V-T32 ⑰ ops 파기 역할은 정해 둔 파기 기록만 Outbox에 적고, 다른 사건은 거절된다', async () => {
    const c = await purgeDb.pool.connect();
    try {
      const at = { clock: systemClock, service: 'ops-svc', target: 'provision-ledger', ref: anyRef(), role: 'ops_audit_purge' };
      expect(await erasureFunctionAttempts(c, at)).toEqual(EXPECTED_ERASURE_ATTEMPTS);
      const { good, rolledBack, committed } = await erasureFunctionRow(c, admin, at);
      expect(rolledBack).toEqual([]);
      expect(committed).toEqual([{ topic: DATA_ERASED_TOPIC, key: 'ops-svc:provision-ledger', record: good }]);
      await admin.query('delete from outbox where topic = $1', [DATA_ERASED_TOPIC]);
    } finally {
      c.release();
    }
  });

  test('LEDGER ① [ASVS v5.0.0-14.2.7] 통신이용자정보는 1년, 통신사실확인자료는 7년이 지난 뒤에만 지우고(같은 시각이면 남긴다), 기한을 모르는 줄(자료 요청이 없는 신고 자료)은 지우지 않는다', async () => {
    const subscriber = await ledger('SUBSCRIBER');
    const cdr = await ledger('CDR');
    const report = await ledger('REPORT');
    const oneYear = retainUntilOf('SUBSCRIBER', SUBMITTED)!;
    const sevenYears = retainUntilOf('CDR', SUBMITTED)!;
    expect(new Date(oneYear).toISOString()).toBe('2027-12-25T01:00:00.000Z');
    expect(new Date(sevenYears).toISOString()).toBe('2033-12-25T01:00:00.000Z');

    expect(await run(oneYear)).toEqual({ candidates: 0, purged: 0 });
    expect(await run(oneYear + 1, true)).toEqual({ candidates: 1, purged: 0 });
    expect(await left()).toEqual([subscriber, cdr, report].sort());
    expect(await run(oneYear + 1)).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual([cdr, report].sort());
    expect(await run(sevenYears)).toEqual({ candidates: 0, purged: 0 });
    expect(await run(sevenYears + 1)).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual([report]);
    expect(await run(sevenYears + 1)).toEqual({ candidates: 0, purged: 0 });

    // 감사 체인에는 해시와 시각만 남고 받은 기관은 남지 않는다. 원본 대조도 맞다
    const [entry] = await chained(subscriber);
    expect(Object.keys(entry!.record!.payload).sort()).toEqual(['purgeBatchId', 'purgedAt', 'requestId', 'retainUntil', 'rowSha256']);
    expect(JSON.stringify(entry)).not.toContain(RECIPIENT);
    expect(await new DrizzleAuditChain(superDb).sourceMatches(entry!)).toBe(true);
  });

  test('LEDGER ② [ASVS v5.0.0-14.2.7] 보류 표시가 걸린 줄은 기한이 지나도 지우지 않고, 보류를 풀면 다음 실행이 지운다', async () => {
    const held = await ledger('SUBSCRIBER', true);
    const free = await ledger('SUBSCRIBER');
    const late = retainUntilOf('SUBSCRIBER', SUBMITTED)! + 10 * 365 * 24 * 60 * 60 * 1000;
    expect(await run(late)).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual([held]);
    expect(await chained(held)).toEqual([]);
    expect(await chained(free)).toHaveLength(1);
    await admin.query('delete from retention_hold');
    expect(await run(late)).toEqual({ candidates: 1, purged: 1 });
    expect(await left()).toEqual([]);
  });

  test('LEDGER ③ 지우기를 기다리는 사이에 보류가 걸리면 지우지 않는다', async () => {
    const id = await ledger('SUBSCRIBER');
    const late = retainUntilOf('SUBSCRIBER', SUBMITTED)! + 1;
    await app.query('begin');
    await app.query("select pg_advisory_xact_lock(hashtext('legal-record-hold'))");
    await hold(id);
    const purging = run(late);
    await expect.poll(async () => (await admin.query("select count(*)::int as n from pg_stat_activity where application_name = 'ops-svc-ledger-purge-it-job' and wait_event_type = 'Lock'")).rows[0].n, { timeout: 15_000 }).toBe(1);
    await app.query('commit');
    expect((await purging).purged).toBe(0);
    expect(await left()).toEqual([id]);
    expect(await chained(id)).toEqual([]);
  });

  test('LEDGER ④ [V-T32] 지운 줄의 ID만 파기 기록으로 Outbox에 함께 적고(보류한 줄은 없다), 적지 못하면 지우기와 체인이 함께 되돌아가고 실패가 남는다', async () => {
    const ids = [await ledger('SUBSCRIBER'), await ledger('SUBSCRIBER')].sort();
    const held = await ledger('SUBSCRIBER', true);
    const late = retainUntilOf('SUBSCRIBER', SUBMITTED)! + 1;
    await admin.query('revoke execute on function public.peaket_erasure_record(uuid, jsonb, jsonb) from ops_audit_purge');
    await expect(run(late)).rejects.toThrow();
    expect(await left()).toEqual([...ids, held].sort());
    expect(await chained(ids[0]!)).toEqual([]);
    expect((await admin.query('select result, candidates, purged from admin_data_access_purge_run')).rows).toEqual([{ result: 'FAILURE', candidates: 2, purged: 0 }]);
    await admin.query('grant execute on function public.peaket_erasure_record(uuid, jsonb, jsonb) to ops_audit_purge');

    await admin.query('delete from outbox');
    expect(await run(late, false, { batchSize: 1 })).toEqual({ candidates: 2, purged: 2 });
    const { rows } = await admin.query<{ topic: string; body: string }>("select topic, convert_from(payload, 'UTF8') as body from outbox order by seq");
    expect(rows.map((r) => r.topic)).toEqual([DATA_ERASED_TOPIC, DATA_ERASED_TOPIC]);
    const sent = rows.map((r) => JSON.parse(r.body) as { service: string; target: string; basis: string; refKind: string; refs: string[]; erasedAt: string });
    for (const e of sent) expect(e).toMatchObject({ service: 'ops-svc', target: 'provision-ledger', basis: 'RETENTION_EXPIRED', refKind: 'ROW', erasedAt: new Date(late).toISOString() });
    expect(sent.flatMap((e) => e.refs).sort()).toEqual(ids);
    expect(rows.map((r) => r.body).join('')).not.toContain(RECIPIENT);
  });

  test('LEDGER ⑤ [ASVS v5.0.0-8.2.1] ops_app은 대장을 지우지 못하고, 파기 역할은 보류를 풀거나 다른 법정 기록을 지우지 못한다(42501)', async () => {
    const id = await ledger('SUBSCRIBER');
    await expect(app.query('delete from provision_ledger where id = $1', [id])).rejects.toMatchObject({ code: '42501' });
    const job = new pg.Client({ connectionString: container!.urlFor('it_purge', 'it-purge') });
    await job.connect();
    try {
      await expect(job.query('select 1 from provision_ledger')).rejects.toMatchObject({ code: '42501' });
      await job.query('set role ops_audit_purge');
      await expect(job.query('update provision_ledger set recipient = 1::text')).rejects.toMatchObject({ code: '42501' });
      await expect(job.query('delete from data_request')).rejects.toMatchObject({ code: '42501' });
    } finally {
      await job.end();
    }
  });
});
