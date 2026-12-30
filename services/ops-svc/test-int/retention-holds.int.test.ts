// V-T32 보전 표시 원장과 접속기록 대상 종류(ops 0110~0112, ADR-0586). 실제 PostgreSQL 18, 운영과 같은 앱 역할(ops_app)로 돈다.
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzleAdminDataAccessStore } from '../src/modules/audit/index.js';
import { DrizzleRetentionHoldStore, RetentionHolds, type RetentionTargets, type RetentionTargetState } from '../src/modules/retention-holds/index.js';
import { fakeReauth, tokenFor } from '../test/event-cancellation-fixtures.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const TARGET = '0194f065-0000-7000-8000-0000000000d1';
const clock = fakeClock({ now: Date.now() });
let pg: PostgresContainer;
let admin: Database;
let app: Database;
let state: RetentionTargetState;
let down: boolean;
const targets: RetentionTargets = {
  find: async (_kind, ref) => ({ state, targetId: ref }),
  set: async () => (down ? Promise.reject(new Error('down')) : state),
};
let holds: RetentionHolds;
const actor = (role: string) => ({ accountId: randomUUID(), sessionId: randomUUID(), role, sourceIp: '192.0.2.7' });
const confirm = (holdId: string, who: ReturnType<typeof actor>) => holds.confirmRelease(holdId, who, tokenFor(who.accountId));
const input = (targetRef = TARGET) => ({ targetKind: 'ORDER' as const, targetRef, reason: 'DISPUTE' as const, documentRef: '2026가합1', note: '소송 중' });

beforeAll(async () => {
  pg = await startPostgres();
  await migrateOps(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'retention-holds-admin', max: 2 });
  await admin.pool.query("create role it_hold_app login password 'it' in role ops_app");
  app = createDatabase({ url: pg.urlFor('it_hold_app', 'it'), applicationName: 'retention-holds-app', max: 6 });
  holds = new RetentionHolds({ store: new DrizzleRetentionHoldStore(app), targets, access: new DrizzleAdminDataAccessStore(app), alerts: { handle: async () => undefined, resolve: async () => undefined }, reauth: fakeReauth(), clock });
}, 300_000);
afterAll(async () => {
  await Promise.allSettled([app?.close(), admin?.close()]);
  pg?.stop();
});
beforeEach(async () => {
  state = 'PRESENT';
  down = false;
  await admin.pool.query('truncate retention_hold');
});

test('V-T32 보전 원장 ① 앱 역할로 걸고 두 사람이 풀며, 행과 접속기록과 감사 기록이 함께 남는다', async () => {
  const cs = actor('cs_agent');
  const lead = actor('cs_lead');
  const holdId = String((await holds.create(input(), cs, randomUUID())).holdId);
  await holds.requestRelease(holdId, '판결 확정', cs);
  await expect(confirm(holdId, cs)).rejects.toMatchObject({ status: 403 });
  expect(await confirm(holdId, lead)).toMatchObject({ status: 'RELEASED', releaseRequestedBy: cs.accountId, releaseConfirmedBy: lead.accountId });
  expect((await holds.list({ limit: 10 }, lead)).items).toEqual([]);
  expect((await holds.list({ limit: 10, statuses: ['RELEASED'], targetKind: 'ORDER', targetId: TARGET }, lead)).items).toHaveLength(1);
  const access = await admin.pool.query<{ work: string }>("select filter->>'work' as work from admin_data_access where target_kind = 'RETENTION_HOLD' order by id");
  // 같은 밀리초에 적힌 줄은 ID 순서가 정해지지 않는다
  expect(access.rows.map((r) => r.work).sort()).toEqual(['HOLD_LIST', 'HOLD_LIST', 'HOLD_RELEASE_CONFIRM', 'HOLD_RELEASE_REQUEST', 'HOLD_SET']);
  const chain = await admin.pool.query<{ t: string }>('select record_type as t from audit_chain where record_id = $1 order by seq', [holdId]);
  expect(chain.rows.map((r) => r.t)).toEqual(['RETENTION_HOLD_SET', 'RETENTION_HOLD_ACTIVE', 'RETENTION_HOLD_RELEASE_REQUESTED', 'RETENTION_HOLD_RELEASE_CONFIRMED', 'RETENTION_HOLD_RELEASED']);
});

test('V-T32 보전 원장 ② 같은 기록을 여럿이 동시에 걸어도 표시는 하나다. 같은 키의 겹친 요청은 같은 표시를 받는다', async () => {
  const many = await Promise.allSettled(Array.from({ length: 5 }, () => holds.create(input(), actor('operator'), randomUUID())));
  expect(many.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  for (const r of many) if (r.status === 'rejected') expect(r.reason).toMatchObject({ status: 409, type: expect.stringMatching(/retention-hold-exists$/) });
  const [one, key] = [actor('operator'), randomUUID()];
  const other = randomUUID();
  const same = await Promise.all(Array.from({ length: 4 }, () => holds.create(input(other), one, key)));
  expect(new Set(same.map((h) => h.holdId)).size).toBe(1);
  expect((await admin.pool.query('select 1 from retention_hold')).rows).toHaveLength(2);
});

test('V-T32 보전 원장 ③ 닿지 못한 표시는 남아 다시 보내고, 목록은 최근 것부터 이어 읽힌다', async () => {
  down = true;
  await expect(holds.create(input(), actor('operator'), randomUUID())).rejects.toMatchObject({ status: 503 });
  down = false;
  expect(await holds.syncPending()).toEqual({ sent: 1, failed: 0 });
  for (let i = 0; i < 2; i++) {
    clock.advance(1);
    await holds.create(input(randomUUID()), actor('operator'), randomUUID());
  }
  const seen: unknown[] = [];
  let cursor: string | undefined;
  do {
    const page = await holds.list({ limit: 2, ...(cursor ? { cursor } : {}) }, actor('operator'));
    seen.push(...page.items.map((h) => h.holdId));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  expect(seen).toHaveLength(3);
  expect(seen).toEqual([...seen].sort().reverse());
});

test('V-T32 보전 원장 ④ 한 사람이 푼 행은 DB가 받지 않고, 앱은 걸고 푼 기록을 지우지 못한다. 접속기록은 조사 화면의 종류도 그대로 받는다', async () => {
  const cs = actor('cs_agent');
  const holdId = String((await holds.create(input(), cs, randomUUID())).holdId);
  await expect(app.pool.query("update retention_hold set status = 'RELEASED', ended_at = now(), release_requested_by = $2, release_confirmed_by = $2 where id = $1", [holdId, cs.accountId])).rejects.toMatchObject({ code: '23514' });
  await expect(app.pool.query('delete from retention_hold')).rejects.toMatchObject({ code: '42501' });
  const { rows } = await admin.pool.query<{ def: string; ok: boolean }>("select pg_get_constraintdef(oid) as def, convalidated as ok from pg_constraint where conname = 'admin_data_access_target_kind_check'");
  expect(rows).toHaveLength(1);
  expect(rows[0]!.ok).toBe(true);
  for (const kind of ['ATTENDEE_LIST', 'SHIPPING_LIST', 'FAN_PROFILE', 'DATA_REQUEST', 'FRAUD_CASE', 'RETENTION_HOLD', 'INVITATION_LIST']) expect(rows[0]!.def).toContain(`'${kind}'`);
});
