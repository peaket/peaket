// OPS-275 ⑳ 접속기록 보존 끝 파기(ops 0056, W8-audit2b 계획 §6 'T4 설계')를 실제 PostgreSQL 18에서 본다.
// 파기 작업은 운영과 같은 꼴로 ops_audit_purge_login 멤버 로그인 역할로 붙어 트랜잭션마다 ops_audit_purge로 바꾼다.
// 체인 원본 대조(DrizzleAuditChain.sourceMatches)는 파기 뒤에도 참이고, 파기 증거 없이 지운 행은 거짓이다.
import { randomUUID } from 'node:crypto';
import type { DataAccessed } from '@peaket/contracts/asyncapi';
import { createDatabase, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import {
  ADMIN_DATA_ACCESS_PURGE_RECORD_TYPE,
  ADMIN_DATA_ACCESS_RECORD_TYPE,
  DrizzleAdminDataAccessPurger,
  DrizzleAdminDataAccessStore,
  DrizzleAuditChain,
  adminDataAccessRowOf,
  adminDataAccessRowSha256,
  type AdminDataAccessRow,
} from '../src/modules/audit/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2028-12-03T03:00:00.000Z');
const ADMIN = '0194f065-0000-7000-8000-00000000ad11';
const SECRET_IP = '198.51.100.77';

let container: PostgresContainer | undefined;
let superDb: Database;
let purgeDb: Database;
let admin: pg.Client;
let appClient: pg.Client;
let store: DrizzleAdminDataAccessStore;
let chain: DrizzleAuditChain;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  await admin.query("CREATE ROLE it_purge LOGIN PASSWORD 'it-purge' IN ROLE ops_audit_purge_login");
  await admin.query("CREATE ROLE it_app LOGIN PASSWORD 'it-app' IN ROLE ops_app");
  superDb = createDatabase({ url: container.url, applicationName: 'ops-svc-purge-it' });
  purgeDb = createDatabase({ url: container.urlFor('it_purge', 'it-purge'), applicationName: 'ops-svc-purge-it-job' });
  appClient = new pg.Client({ connectionString: container.urlFor('it_app', 'it-app') });
  await appClient.connect();
  store = new DrizzleAdminDataAccessStore(superDb);
  chain = new DrizzleAuditChain(superDb);
});
afterAll(async () => {
  await appClient?.end().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  await purgeDb?.close().catch(() => undefined);
  await superDb?.close().catch(() => undefined);
  container?.stop();
});

function row(retainUntilMs: number): AdminDataAccessRow {
  const occurredAtMs = retainUntilMs - 2 * 365 * 24 * HOUR;
  return {
    id: randomUUID(),
    adminAccountId: ADMIN,
    actorRole: 'operator',
    promoterId: null,
    action: 'VIEW_UNMASKED',
    targetKind: 'FAN_PROFILE',
    eventId: null,
    filter: { fields: ['NAME'] },
    occurredAtMs,
    reason: '분쟁 확인',
    targetCount: 1,
    format: null,
    sourceIp: SECRET_IP,
    sourceService: 'ops-svc',
    recordedAtMs: occurredAtMs,
    retainUntilMs,
  };
}

const entryOf = async (recordType: string, recordId: string) => {
  const all = await chain.entriesBetween(1, 1_000_000);
  return all.find((e) => e.record?.recordType === recordType && e.record.recordId === recordId);
};
const ids = async () => (await admin.query('select id::text as id from admin_data_access')).rows.map((r: { id: string }) => r.id);

describe('OPS-275 ⑳ 접속기록 보존 끝 파기(PostgreSQL)', () => {
  const expired = row(NOW - HOUR);
  const boundary = row(NOW);
  const future = row(NOW + HOUR);

  test('OPS-275 ⑳ ① 보존 끝이 지난 행만 파기 증거를 남기고 지우며(같으면 남김), 체인·파기 기록에 접속지 원문이 없다', async () => {
    for (const r of [expired, boundary, future]) expect(await store.record(r)).toBe('recorded');
    const purger = new DrizzleAdminDataAccessPurger(purgeDb, { setRole: true });
    const batchId = randomUUID();
    const run = await purger.run({ nowMs: NOW, runId: randomUUID(), batchId, dryRun: false });
    expect(run).toMatchObject({ result: 'SUCCESS', dryRun: false, candidates: 1, purged: 1 });
    expect((await ids()).sort()).toEqual([boundary.id, future.id].sort());

    const { rows: purges } = await admin.query('select id::text as id, row_sha256, batch_id::text as batch_id from admin_data_access_purge');
    expect(purges).toEqual([{ id: expired.id, row_sha256: adminDataAccessRowSha256(expired), batch_id: batchId }]);
    const purged = await entryOf(ADMIN_DATA_ACCESS_PURGE_RECORD_TYPE, expired.id);
    expect(Object.keys(purged!.record!.payload).sort()).toEqual(['purgeBatchId', 'purgedAt', 'retainUntil', 'rowSha256']);
    expect(purged!.record!.payload).toMatchObject({ rowSha256: adminDataAccessRowSha256(expired), purgeBatchId: batchId, retainUntil: new Date(NOW - HOUR).toISOString() });
    const { rows: texts } = await admin.query("select record_json::text as j from audit_chain union all select row_to_json(p)::text from admin_data_access_purge p");
    expect(texts.map((t: { j: string }) => t.j).join('')).not.toContain(SECRET_IP);

    const { rows: runs } = await admin.query('select dry_run, result, candidates, purged from admin_data_access_purge_run');
    expect(runs).toEqual([{ dry_run: false, result: 'SUCCESS', candidates: 1, purged: 1 }]);
  });

  test('OPS-275 ⑳ ② 파기 뒤 체인 원본 대조는 참이고, 파기 증거 없이 지운 행은 거짓(변조)이다', async () => {
    expect(await chain.sourceMatches((await entryOf(ADMIN_DATA_ACCESS_RECORD_TYPE, expired.id))!)).toBe(true);
    expect(await chain.sourceMatches((await entryOf(ADMIN_DATA_ACCESS_PURGE_RECORD_TYPE, expired.id))!)).toBe(true);
    expect(await chain.sourceMatches((await entryOf(ADMIN_DATA_ACCESS_RECORD_TYPE, future.id))!)).toBe(true);
    // 표 주인(슈퍼유저)이 증거 없이 지우면 원본 대조가 거짓이다
    await admin.query('delete from admin_data_access where id = $1::uuid', [future.id]);
    expect(await chain.sourceMatches((await entryOf(ADMIN_DATA_ACCESS_RECORD_TYPE, future.id))!)).toBe(false);
  });

  test('OPS-275 ⑳ ③ 다시 돌려도 이미 지운 행을 다시 기록하지 않고(멱등), 드라이런은 대상 수만 센다', async () => {
    const purger = new DrizzleAdminDataAccessPurger(purgeDb, { setRole: true });
    const again = await purger.run({ nowMs: NOW, runId: randomUUID(), batchId: randomUUID(), dryRun: false });
    expect(again).toMatchObject({ candidates: 0, purged: 0 });
    expect((await admin.query('select count(*)::int as n from admin_data_access_purge')).rows[0].n).toBe(1);
    expect((await admin.query('select count(*)::int as n from audit_chain where record_type = $1', [ADMIN_DATA_ACCESS_PURGE_RECORD_TYPE])).rows[0].n).toBe(1);

    const later = NOW + 2 * HOUR; // 경계 행(retain_until = NOW)이 이제 지났다
    const dry = await purger.run({ nowMs: later, runId: randomUUID(), batchId: randomUUID(), dryRun: true });
    expect(dry).toMatchObject({ dryRun: true, candidates: 1, purged: 0 });
    expect(await ids()).toEqual([boundary.id]);
  });

  test('OPS-275 ⑳ ④ ops_app은 접속기록 행을 지우거나 고치거나 파기 기록을 쓰지 못하고, 파기 역할은 다른 표를 지우지 못한다(42501)', async () => {
    await expect(appClient.query('delete from admin_data_access where id = $1::uuid', [boundary.id])).rejects.toMatchObject({ code: '42501' });
    await expect(appClient.query("update admin_data_access set reason = 'x' where id = $1::uuid", [boundary.id])).rejects.toMatchObject({ code: '42501' });
    await expect(
      appClient.query("insert into admin_data_access_purge (id, row_sha256, retain_until, purged_at, batch_id) values ($1, $2, now() - interval '1 day', now(), $3)", [boundary.id, 'a'.repeat(64), randomUUID()]),
    ).rejects.toMatchObject({ code: '42501' });
    // ops_app은 검증을 위해 파기 기록을 읽는다
    await expect(appClient.query('select count(*) from admin_data_access_purge')).resolves.toBeTruthy();

    const purgeClient = new pg.Client({ connectionString: container!.urlFor('it_purge', 'it-purge') });
    await purgeClient.connect();
    try {
      // 로그인 역할 자체에는 표 권한이 없다
      await expect(purgeClient.query('select 1 from admin_data_access limit 1')).rejects.toMatchObject({ code: '42501' });
      await purgeClient.query('set role ops_audit_purge');
      await expect(purgeClient.query('delete from access_finding')).rejects.toMatchObject({ code: '42501' });
      await expect(purgeClient.query('delete from audit_chain')).rejects.toMatchObject({ code: '42501' });
      await expect(purgeClient.query('update admin_data_access_purge set row_sha256 = row_sha256')).rejects.toMatchObject({ code: '42501' });
    } finally {
      await purgeClient.end();
    }
  });
});

describe('FR-064 굿즈 배송지 접근 기록(PostgreSQL, ADR-0531)', () => {
  test('FR-064 ⑧ core-svc가 보낸 배송지 보기와 배송 명단이 표의 제약을 지나 저장되고, 체인 원본 대조가 맞고, 다시 받아도 한 행이다', async () => {
    const base = {
      sourceService: 'core-svc',
      actorAccountId: ADMIN,
      actorRole: 'partner_member',
      targetKind: 'SHIPPING_LIST',
      promoterId: randomUUID(),
      sourceIp: SECRET_IP,
      occurredAt: new Date(NOW).toISOString(),
    } as const;
    const viewed: DataAccessed = { ...base, eventKey: randomUUID(), action: 'VIEW_UNMASKED', orderId: randomUUID(), targetCount: 1 };
    const exported: DataAccessed = { ...base, eventKey: randomUUID(), action: 'DOWNLOAD', reason: '발송 준비', format: 'XLSX', targetCount: 0, itemStatuses: ['READY', 'SHIPPED'], orderedFrom: '2028-12-01' };
    for (const event of [viewed, exported]) {
      expect(await store.record(adminDataAccessRowOf(event, NOW))).toBe('recorded');
      expect(await store.record(adminDataAccessRowOf(event, NOW + HOUR))).toBe('duplicate');
      expect(await chain.sourceMatches((await entryOf(ADMIN_DATA_ACCESS_RECORD_TYPE, event.eventKey))!)).toBe(true);
    }
    const { rows } = await admin.query('select id::text as id, action, event_id, filter, reason from admin_data_access where target_kind = $1 order by action desc', ['SHIPPING_LIST']);
    expect(rows).toEqual([
      { id: viewed.eventKey, action: 'VIEW_UNMASKED', event_id: null, filter: { orderId: viewed.orderId }, reason: null },
      { id: exported.eventKey, action: 'DOWNLOAD', event_id: null, filter: { statuses: ['READY', 'SHIPPED'], from: '2028-12-01' }, reason: '발송 준비' },
    ]);
  });
});
