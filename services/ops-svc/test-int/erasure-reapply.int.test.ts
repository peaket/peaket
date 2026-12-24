// V-T32 파기 기록에서 다시 지우기까지 끝에서 끝(ADR-0555, FR-044, RB-10). 실제 PostgreSQL 18에서 네 서비스의 실제 파기 코드가 지우고 적으면,
// 그 기록만으로 파기 전 사본(백업을 되살린 DB)을 다시 지웠을 때 살아 있는 DB와 같아지는지 본다.
// 되살린 DB는 파기 전에 뜬 사본(CREATE DATABASE … TEMPLATE)이다. 실제 시점 복원은 loadtest/gameday-pitr.mjs가 한다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, DATA_ERASED_TOPIC, type Database, ensureMonthlyPartitions, ensureOutboxPartitions, ERASURE_TARGETS, type ErasureRecord, fakeClock, maintenanceMetrics, PlatformMetrics, uuidv7 } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../../core-svc/scripts/migrate.mjs';
import { coreMaintenanceTasks } from '../../core-svc/src/maintenance-tasks.js';
import { DrizzleCatalogRepository } from '../../core-svc/src/modules/catalog/adapters/db/drizzle-catalog-repository.js';
import { DrizzleReviewStore } from '../../core-svc/src/modules/review/adapters/db/drizzle-review-store.js';
import { migrateIdentity } from '../../identity-svc/scripts/migrate.mjs';
import { DrizzleSessionStore } from '../../identity-svc/src/modules/session/adapters/db/drizzle-session-store.js';
import { completeWithdrawal } from '../../identity-svc/src/modules/session/application/withdraw-account.js';
import { DrizzleVerificationStore } from '../../identity-svc/src/modules/verification/adapters/db/drizzle-verification-store.js';
import { migratePayment } from '../../payment-svc/scripts/migrate.mjs';
import { paymentRetentionTasks } from '../../payment-svc/src/maintenance-tasks.js';
import { migrateTicket } from '../../ticket-svc/scripts/migrate.mjs';
import { DrizzleTransferStore } from '../../ticket-svc/src/modules/ticket/adapters/db/drizzle-transfer-store.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { DataErasedEventsHandler } from '../src/consumers/data-erased-events.js';
import { DirObjectFolder, DrizzleErasureRecordStore, ERASURE_REFS_KEEP_MS, ErasureCopies, ErasureReapply, erasureRefsPurgeTask, ErasureRefused } from '../src/modules/erasure/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DAY = 86_400_000;
/** 오늘 04:30(한국 시각). 정비 시간 안의 일도 함께 돈다. 마이그레이션이 만든 Outbox 파티션이 오늘 날짜라 오늘을 쓴다 */
const NOW = Math.floor((Date.now() + 9 * 3_600_000) / DAY) * DAY - 9 * 3_600_000 + 4.5 * 3_600_000;
const clock = fakeClock({ now: NOW });
const RESTORED_TO = new Date(NOW - 60_000).toISOString();
const ago = (days: number) => new Date(NOW - days * DAY);

const GONE = randomUUID();
const KEPT = randomUUID();
const EMAIL = 'gone-person@example.com';
const APPROVED = { requestedBy: randomUUID(), approvedBy: randomUUID() };

const SERVICES = { 'identity-svc': migrateIdentity, 'core-svc': migrateCore, 'payment-svc': migratePayment, 'ticket-svc': migrateTicket };
type Service = keyof typeof SERVICES;
const services = Object.keys(SERVICES) as Service[];
const dbName = (s: Service) => s.replace('-svc', '');

let pg: PostgresContainer;
let ops: Database;
let dir: string;
let copies: ErasureCopies;
let records: ErasureRecord[];
const live = {} as Record<Service, Database>;
const restored = {} as Record<Service, Database>;

const urlOf = (name: string) => pg.url.replace(/\/peaket$/, `/${name}`);
const open = (name: string) => createDatabase({ url: urlOf(name), applicationName: `erasure-it-${name}`, max: 4 });

/** NOT NULL인데 기본값이 없는 칸을 뜻 없는 값으로 채워 넣는다. 뜻이 있는 칸은 부르는 쪽이 준다 */
async function seed(db: Database, table: string, values: Record<string, unknown>): Promise<void> {
  const [schema, name] = table.includes('.') ? table.split('.') : ['public', table];
  const { rows } = await db.pool.query<{ column_name: string; data_type: string }>(
    `select column_name, data_type from information_schema.columns where table_schema = $1 and table_name = $2 and is_nullable = 'NO' and column_default is null and is_generated = 'NEVER'`,
    [schema, name],
  );
  // 정해진 값만 받는 칸은 검사 제약의 첫 값을 넣는다
  const checks = await db.pool.query<{ def: string }>(`select pg_get_constraintdef(oid) as def from pg_constraint where contype = 'c' and conrelid = $1::regclass`, [table]);
  const allowed = new Map(checks.rows.flatMap((c) => [...c.def.matchAll(/\(?(\w+) = (?:ANY \(ARRAY\[)?'([^']+)'/g)].map((m) => [m[1]!, m[2]!] as const)).reverse());
  const filler = (type: string): unknown => (type === 'uuid' ? randomUUID() : type.startsWith('timestamp') ? ago(10) : /int|numeric/.test(type) ? 1 : type === 'boolean' ? false : type === 'bytea' ? Buffer.from(randomUUID()) : type.startsWith('json') ? '{}' : `x-${randomUUID()}`);
  const row: Record<string, unknown> = { ...Object.fromEntries(rows.map((r) => [r.column_name, allowed.get(r.column_name) ?? filler(r.data_type)])), ...values };
  const columns = Object.keys(row);
  await db.pool.query(`insert into ${table} (${columns.map((c) => `"${c}"`).join(',')}) values (${columns.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row));
}

async function seedPerson(accountId: string, email: string): Promise<void> {
  const i = live['identity-svc'];
  const sessionId = uuidv7(clock);
  await seed(i, 'account', { id: accountId, status: 'ACTIVE', email, email_verified: true, nickname: email.slice(0, 5), nickname_key: email, phone: '+821000000000', member_code: email.slice(0, 8), saved_booker_name: '홍길동', saved_booker_phone: '+821000000001' });
  await seed(i, 'account_provider', { account_id: accountId, provider: 'kakao' });
  const deviceId = randomUUID();
  await seed(i, 'device', { id: deviceId, account_id: accountId });
  await seed(i, 'session', { id: sessionId, account_id: accountId, device_id: deviceId, device_label: 'Chrome · Windows' });
  await seed(i, 'refresh_token_hash', { session_id: sessionId });
  await seed(i, 'consent', { account_id: accountId, kind: 'TERMS' });
  await seed(i, 'account_merge', { primary_account_id: accountId, merged_account_id: accountId });
  await seed(i, 'identity_verification', { account_id: accountId, verified_at: ago(100) });
  await seed(i, 'verification_attempt', { account_id: accountId, purpose: 'FIRST', status: 'VERIFIED' });
  await seed(i, 'verification_attempt', { account_id: accountId, purpose: 'FIRST', status: 'UNDER_14' });

  const c = live['core-svc'];
  const reviewId = randomUUID();
  await seed(c, 'review', { id: reviewId, account_id: accountId, body: `${email} 후기`, rating: 5, content_fingerprint: 'f', author_display: '홍**' });
  await seed(c, 'review_image', { account_id: accountId, status: 'READY' });
}

/** 목록에 있는 표 전체. 되살린 뒤 다시 지운 DB와 살아 있는 DB를 견준다 */
async function contentOf(db: Database, service: Service): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  const tables = new Set(Object.values(ERASURE_TARGETS[service]!).flatMap((t) => t.steps.map((s) => s.table)));
  if (service === 'identity-svc') tables.add('retention.verification_record');
  for (const t of [...tables].sort()) out[t] = (await db.pool.query<{ j: unknown }>(`select to_jsonb(t) as j from ${t} t order by to_jsonb(t)::text`)).rows.map((r) => r.j);
  return out;
}

const partitions = async (db: Database) => (await db.pool.query<{ name: string }>(`select c.relname as name from pg_class c where c.relname like 'notification_delivery_p%' and c.relkind = 'r' order by 1`)).rows.map((r) => r.name);
const job = (service: Service, sources = [copies, new DrizzleErasureRecordStore(ops)] as ConstructorParameters<typeof ErasureReapply>[1], target = restored[service]) => new ErasureReapply(target, sources, () => clock.now());

beforeAll(async () => {
  pg = await startPostgres();
  dir = await mkdtemp(join(tmpdir(), 'peaket-erasure-'));
  await migrateOps(pg.url);
  ops = createDatabase({ url: pg.url, applicationName: 'erasure-it-ops', max: 4 });
  copies = new ErasureCopies(new DirObjectFolder(dir), () => clock.now());
  for (const s of services) {
    await ops.pool.query(`create database ${dbName(s)}`);
    await SERVICES[s](urlOf(dbName(s)));
    live[s] = open(dbName(s));
    await ensureOutboxPartitions(live[s], clock);
  }

  // 1) 개인정보를 넣는다: 탈퇴할 사람과 남을 사람, 보존이 끝난 것과 남은 것
  await seedPerson(GONE, EMAIL);
  await seedPerson(KEPT, 'kept-person@example.com');
  await seed(live['identity-svc'], 'retention.verification_record', { account_id: randomUUID(), delete_at: ago(1) });
  await seed(live['identity-svc'], 'retention.verification_record', { account_id: randomUUID(), delete_at: ago(-1) });
  for (const purgeAt of [ago(1), ago(-1)]) await seed(live['core-svc'], 'content_report', { status: 'RESOLVED', category: 'SPAM', detail: '신고 내용', purge_at: purgeAt });
  await ensureMonthlyPartitions(live['core-svc'], fakeClock({ now: NOW - 200 * DAY }), { table: 'notification_delivery', key: 'timestamptz' });
  const oldPayment = uuidv7(fakeClock({ now: NOW - 6 * 366 * DAY }));
  for (const id of [oldPayment, uuidv7(clock)]) {
    await seed(live['payment-svc'], 'payment', { id, event_id: randomUUID(), pg: 'SIMULATOR', status: 'APPROVED', approved_at: ago(1), attempt_no: 1 });
    await seed(live['payment-svc'], 'payment_event', { payment_id: id, type: 'APPROVED' });
  }
  for (const [accountId, days] of [[GONE, 40], [GONE, 35], [KEPT, 1]] as const) await seed(live['ticket-svc'], 'transfer_withdrawal_run', { account_id: accountId, state: 'DONE', created_at: ago(days) });
  for (const days of [8, 1]) await seed(live['ticket-svc'], 'transfer_notice', { type: 'TRANSFER_OFFERED', party: 'SENDER', sent_at: ago(days) });

  // 2) 백업: 파기 전 사본. 템플릿으로 쓰려면 붙은 연결이 없어야 한다
  for (const s of services) {
    await live[s].close();
    await ops.pool.query(`create database ${dbName(s)}_restored template ${dbName(s)}`);
    live[s] = open(dbName(s));
    restored[s] = open(`${dbName(s)}_restored`);
  }

  // 3) 서비스의 실제 파기 코드로 지운다
  const sessions = new DrizzleSessionStore(live['identity-svc'], clock);
  const verifications = new DrizzleVerificationStore(live['identity-svc']);
  await sessions.transaction((tx) => completeWithdrawal(tx, GONE, NOW));
  await verifications.eraseAccount(GONE, NOW);
  await verifications.purgeVerificationRecords(NOW);
  const core = live['core-svc'];
  const reviews = new DrizzleReviewStore(core);
  await reviews.purgeWithdrawnAccount(GONE, { nowMs: NOW, recheckAtMs: NOW + 960_000 });
  await new DrizzleCatalogRepository(core, core, clock).purgeWishes(GONE);
  await reviews.purgeExpiredReports(NOW, 100);
  await coreMaintenanceTasks(core, clock, { PEAKET_ENV: 'local' }).tasks.find((t) => t.name === 'notification-delivery-purge')!.run();
  await paymentRetentionTasks(live['payment-svc'], clock, maintenanceMetrics(new PlatformMetrics('t').registry, 'payment-svc'))[0]!.run();
  const transfers = new DrizzleTransferStore({ database: live['ticket-svc'], clock });
  await transfers.purgeWithdrawalRuns(NOW - 30 * DAY);
  await transfers.purgeSent(NOW - 7 * DAY);

  // 4) Outbox의 사건을 소비자 처리기로 보낸다(두 번 받아도 같다)
  const handler = new DataErasedEventsHandler(new DrizzleErasureRecordStore(ops), copies, clock);
  records = [];
  for (const s of services) {
    const { rows } = await live[s].pool.query<{ msg_key: string; payload: Buffer }>('select msg_key, payload from outbox where topic = $1 order by id', [DATA_ERASED_TOPIC]);
    for (const [i, r] of [...rows, ...rows].entries()) {
      const event = handler.decode({ topic: DATA_ERASED_TOPIC, partition: 0, offset: String(i), key: r.msg_key, value: r.payload, headers: {} } as never);
      await handler.handle(event);
      if (i < rows.length && event.kind === 'record') records.push(event.record);
    }
  }
}, 300_000);

afterAll(async () => {
  await Promise.allSettled([ops, ...Object.values(live), ...Object.values(restored)].map((d) => d?.close()));
  pg?.stop();
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe('V-T32 파기 기록과 다시 지우기(실제 DB)', () => {
  test('V-T32 ① 목록의 모든 대상이 기록되고, 기록은 한 번씩이며 개인정보 원문이 없다', async () => {
    const expected = services.flatMap((s) => Object.keys(ERASURE_TARGETS[s]!).map((t) => `${s} ${t}`)).sort();
    expect([...new Set(records.map((r) => `${r.service} ${r.target}`))].sort()).toEqual(expected);
    expect(services.length).toBe(Object.keys(ERASURE_TARGETS).length);
    const { rows } = await ops.pool.query<{ n: number; text: string }>('select count(*)::int as n, jsonb_agg(to_jsonb(e))::text as text from erasure_record e');
    expect(rows[0]!.n).toBe(records.length);
    expect(rows[0]!.text).not.toMatch(/example\.com|홍|\+82/);
    expect(rows[0]!.text).toContain(GONE);
    expect(rows[0]!.text).not.toContain(KEPT);
  });

  test('V-T32 ② 되살린 DB에는 개인정보가 다시 보이고, 미리 보기는 아무것도 바꾸지 않는다', async () => {
    const emailOf = async () => (await restored['identity-svc'].pool.query('select email from account where id = $1', [GONE])).rows;
    expect(await emailOf()).toEqual([{ email: EMAIL }]);
    const before = await contentOf(restored['identity-svc'], 'identity-svc');
    const plan = await job('identity-svc').preview('identity-svc', RESTORED_TO);
    expect(plan.pending).toBeGreaterThan(0);
    expect(plan).toMatchObject({ records: 3, refs: 3, targets: { account: 1, verification: 1, 'verification-record': 1 } });
    expect(await contentOf(restored['identity-svc'], 'identity-svc')).toEqual(before);
  });

  test('V-T32 ⑤ 승인이 모자라거나 계획·DB·시점이 다르면 아무것도 지우지 않는다', async () => {
    const run = job('identity-svc');
    const { plan } = await run.preview('identity-svc', RESTORED_TO);
    const before = await contentOf(restored['identity-svc'], 'identity-svc');
    const one = APPROVED.requestedBy;
    await expect(run.execute('identity-svc', RESTORED_TO, { plan, requestedBy: one, approvedBy: one.toUpperCase() })).rejects.toThrow(/두 사람/);
    await expect(run.execute('identity-svc', RESTORED_TO, { plan, requestedBy: one, approvedBy: '' })).rejects.toThrow(ErasureRefused);
    await expect(run.execute('identity-svc', RESTORED_TO, { plan: '0'.repeat(64), ...APPROVED })).rejects.toThrow(/미리 보기부터/);
    await expect(run.execute('core-svc', RESTORED_TO, { plan, ...APPROVED })).rejects.toThrow(/의 것이 아니다/);
    await expect(run.preview('purchase-svc', RESTORED_TO)).rejects.toThrow(RangeError);
    await expect(run.preview('identity-svc', new Date(NOW + DAY).toISOString())).rejects.toThrow(/지난 시각/);
    expect(await contentOf(restored['identity-svc'], 'identity-svc')).toEqual(before);
    expect((await ops.pool.query('select 1 from erasure_reapply_run')).rowCount).toBe(0);
  });

  test('V-T32 ③ 다시 지우면 살아 있는 DB와 같아지고, 한 번 더 돌려도 그대로다', async () => {
    for (const s of services) {
      const run = job(s);
      const plan = await run.preview(s, RESTORED_TO);
      expect(plan.pending, s).toBeGreaterThan(0);
      const done = await run.execute(s, RESTORED_TO, { plan: plan.plan, ...APPROVED });
      expect(done, s).toMatchObject({ result: 'SUCCESS', records: plan.records, applied: plan.records, remaining: 0 });
      expect(done.changed, s).toBeGreaterThan(0);
      expect(await contentOf(restored[s], s), s).toEqual(await contentOf(live[s], s));
      expect(await run.execute(s, RESTORED_TO, { plan: plan.plan, ...APPROVED }), s).toMatchObject({ result: 'SUCCESS', changed: 0, remaining: 0 });
    }
    // 처리 기록은 지우지 않고 보존 전용 표로 옮긴다
    expect((await restored['identity-svc'].pool.query('select 1 from retention.verification_record where account_id = $1', [GONE])).rowCount).toBe(1);
    expect(await partitions(restored['core-svc'])).toEqual(await partitions(live['core-svc']));
    const { rows } = await ops.pool.query<{ result: string; n: number }>('select result, count(*)::int as n from erasure_reapply_run group by result');
    expect(rows).toEqual([{ result: 'SUCCESS', n: services.length * 2 }]);
  });

  test('V-T32 ⑥ ops DB가 옛날로 돌아가 기록을 잃어도 사본만으로 같은 계획이 나오고, 읽지 못한 사본이 있으면 멈춘다', async () => {
    const both = await job('identity-svc').preview('identity-svc', RESTORED_TO);
    expect(await job('identity-svc', [copies]).preview('identity-svc', RESTORED_TO)).toEqual(both);
    expect(() => job('identity-svc', [])).toThrow(ErasureRefused);
    const day = join(dir, 'erasures/v1', (await readdir(join(dir, 'erasures/v1')))[0]!);
    await writeFile(join(day, 'broken.json'), '{"eventKey":');
    await expect(job('identity-svc', [copies]).preview('identity-svc', RESTORED_TO)).rejects.toThrow(/사본을 읽지 못했다/);
    await rm(join(day, 'broken.json'));
  });

  test('V-T32 ⑦ 견주기는 지우고 적지 않은 것과 적고 지우지 못한 것을 찾는다', async () => {
    const db = live['identity-svc'];
    const later = fakeClock({ now: NOW + 2 * 3_600_000 });
    const from = new Date(NOW - 3_600_000).toISOString();
    const check = (sources: ConstructorParameters<typeof ErasureReapply>[1]) => new ErasureReapply(db, sources, () => later.now()).reconcile('identity-svc', from);
    const store = new DrizzleErasureRecordStore(ops);
    expect(await check([store])).toEqual({ notErased: [], notRecorded: [] });

    const verification = records.find((r) => r.target === 'verification')!;
    await seed(db, 'identity_verification', { account_id: GONE });
    expect(await check([store])).toEqual({ notErased: [verification.eventKey], notRecorded: [] });
    await db.pool.query('delete from identity_verification where account_id = $1', [GONE]);

    await db.pool.query(`update account set status = 'DELETED', deleted_at = $2 where id = $1`, [KEPT, new Date(NOW)]);
    expect(await check([store])).toEqual({ notErased: [], notRecorded: [KEPT] });
    const lost = { list: async (s: string, at: number) => (await store.list(s, at)).filter((r) => r.eventKey !== verification.eventKey), saveRun: async () => {} };
    expect((await check([lost])).notRecorded.sort()).toEqual([KEPT, verification.eventKey].sort());
  });

  test('V-T32 ⑧ API 역할은 넣기만 하고, 40일이 지나면 정비 역할이 ID만 비운다. 비운 기록으로는 다시 지우지 않는다', async () => {
    const asRole = async (role: string, text: string) => {
      const c = await ops.pool.connect();
      try {
        await c.query('begin');
        await c.query(`set local role ${role}`);
        return await c.query(text);
      } finally {
        await c.query('rollback');
        c.release();
      }
    };
    for (const role of ['ops_app', 'ops_purge_writer']) {
      for (const text of ['select refs from erasure_record', 'delete from erasure_record', 'update erasure_record set refs = null', 'select 1 from erasure_reapply_run']) await expect(asRole(role, text), `${role} ${text}`).rejects.toThrow(/permission denied/);
      const insert = `insert into erasure_record (event_key, service, target, basis, ref_kind, refs, ref_count, tables, erased_at, recorded_at)
        values ('${randomUUID()}', 'identity-svc', 'account', 'WITHDRAWAL', 'ACCOUNT', '{${randomUUID()}}', 1, '[]', now(), now()) on conflict (event_key) do nothing`;
      expect((await asRole(role, insert)).rowCount).toBe(1);
    }
    await expect(asRole('ops_maintenance', 'delete from erasure_record')).rejects.toThrow(/permission denied/);
    expect((await asRole('ops_maintenance', "update erasure_record set refs = null where erased_at < now() + interval '1 day' and refs is not null")).rowCount).toBe(records.length);

    const task = (now: number) => erasureRefsPurgeTask(ops, fakeClock({ now })).run();
    expect(await task(NOW + ERASURE_REFS_KEEP_MS)).toEqual({ purged: 0 });
    expect(await task(NOW + ERASURE_REFS_KEEP_MS + 1_000)).toEqual({ purged: records.length });
    const { rows } = await ops.pool.query<{ n: number }>('select sum(ref_count)::int as n from erasure_record where refs is null');
    expect(rows[0]!.n).toBe(records.reduce((n, r) => n + r.refs.length, 0));
    await expect(job('identity-svc', [new DrizzleErasureRecordStore(ops)]).preview('identity-svc', RESTORED_TO)).rejects.toThrow(/이미 비운/);
  });
});
