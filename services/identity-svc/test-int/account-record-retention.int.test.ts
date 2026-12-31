// V-T32 계정 ID가 든 기록 셋(끝난 세션, 현장 스태프 배정, 부스 본인확인 대조)의 보존 기한(docs/data.md §6)을 실제 PostgreSQL 18에서 앱 역할로 본다.
import { randomBytes, randomUUID } from 'node:crypto';
import { createDatabase, type Database, fakeClock, uuidv7 } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { serviceStage, type ServiceStage } from '../../../packages/platform/test-int/partition-service-stage.js';
import { kst, urlOf } from '../../../packages/platform/test-int/partition-stage.js';
import { migrateIdentity } from '../scripts/migrate.mjs';
import { accountRecordRetentionTasks } from '../src/modules/session/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DAY = 86_400_000;
let container: PostgresContainer | undefined;
let s: ServiceStage;
let app: Database;
let clock: ReturnType<typeof fakeClock>;
const ago = (days: number) => new Date(clock.now() - days * DAY);

beforeAll(async () => {
  container = await startPostgres();
  s = await serviceStage({ adminUrl: container.url, db: 'identity', migrate: migrateIdentity });
  app = createDatabase({ url: urlOf(s.ownerUrl, new URL(s.ownerUrl).pathname.slice(1), s.logins.app), applicationName: 'account-record-retention-it', max: 2 });
  clock = fakeClock({ now: kst(s.today, '04:30:00') });
}, 300_000);
afterAll(async () => {
  await app?.close();
  await s?.close();
  container?.stop();
});
beforeEach(async () => {
  await s.admin.query('truncate account, session, refresh_token_hash, session_create_key, staff_assignment, scanner_session, booth_reverification, account_hold cascade; delete from outbox');
});

const run = (name: string) => accountRecordRetentionTasks(app, clock).find((t) => t.name === name)!.run();
const idsIn = async (table: string) => (await s.admin.query<{ id: string }>(`select id::text as id from ${table}`)).rows.map((r) => r.id).sort();
const records = async () =>
  (await s.admin.query<{ payload: Buffer }>("select payload from outbox where topic = 'audit.data-erased' order by seq")).rows
    .map((r) => JSON.parse(r.payload.toString('utf8')) as { target: string; refs: string[] })
    .map((r) => [r.target, r.refs]);

async function account(o: { openHold?: boolean } = {}): Promise<string> {
  const id = randomUUID();
  await s.admin.query("insert into account (id, status, created_at) values ($1, 'ACTIVE', now() - interval '3 years')", [id]);
  if (o.openHold) await s.admin.query("insert into account_hold (source_ref, account_id, kind, state, source_version, updated_at) values ($1, $2, 'DISPUTE', 'OPEN', 1, now())", [randomUUID(), id]);
  return id;
}

async function session(o: { accountId?: string; createdDaysAgo: number; idleDaysAgo: number; terminatedDaysAgo?: number }): Promise<string> {
  const id = uuidv7(fakeClock({ now: clock.now() - o.createdDaysAgo * DAY }));
  await s.admin.query(
    `insert into session (id, account_id, refresh_hash, refresh_family, absolute_expires_at, idle_expires_at, terminated_at, login_verdict) values ($1, $2, $3, $4, $5, $6, $7, 'ALLOW')`,
    [id, o.accountId ?? (await account()), randomBytes(32), randomUUID(), ago(o.idleDaysAgo - 5), ago(o.idleDaysAgo), o.terminatedDaysAgo === undefined ? null : ago(o.terminatedDaysAgo)],
  );
  await s.admin.query('insert into refresh_token_hash (hash, session_id, refresh_family, issued_at, expires_at) values ($1, $2, $3, $4, $4)', [randomBytes(32), id, randomUUID(), ago(o.idleDaysAgo)]);
  return id;
}

test('V-T32 끝난 세션 ① 끝내거나 만료된 지 90일이 지난 세션과 딸린 행만 지운다. 쓰는 중인 오래된 세션과 이의 제기가 열린 계정의 세션은 남긴다', async () => {
  await session({ createdDaysAgo: 100, idleDaysAgo: -10, terminatedDaysAgo: 91 });
  await session({ createdDaysAgo: 130, idleDaysAgo: 91 });
  const kept = [
    await session({ createdDaysAgo: 100, idleDaysAgo: -10, terminatedDaysAgo: 89 }),
    await session({ createdDaysAgo: 200, idleDaysAgo: -10 }),
    await session({ accountId: await account({ openHold: true }), createdDaysAgo: 200, idleDaysAgo: 150 }),
  ];
  await run('session-ended-purge');
  expect(await idsIn('session')).toEqual([...kept].sort());
  expect((await s.admin.query('select 1 from refresh_token_hash')).rowCount).toBe(3);
});

async function assignment(o: { validUntilDaysAgo: number; status: string; accountId?: string }): Promise<string> {
  const [id, accountId] = [randomUUID(), o.accountId ?? (await account())];
  await s.admin.query(
    `insert into staff_assignment (id, account_id, event_id, role, invite_expires_at, invited_by, valid_from, valid_until, status) values ($1, $2, $3, 'gate_staff', $4, $5, $4, $6, $7)`,
    [id, accountId, randomUUID(), ago(o.validUntilDaysAgo + 1), randomUUID(), ago(o.validUntilDaysAgo), o.status],
  );
  await s.admin.query(
    `insert into scanner_session (id, staff_assignment_id, staff_account_id, scanner_device_id, role, approved_at, expires_at, terminated_at) values ($1, $2, $3, $4, 'gate_staff', $5, $5, $5)`,
    [randomUUID(), id, accountId, randomUUID(), ago(o.validUntilDaysAgo)],
  );
  return id;
}

test('V-T32 스태프 배정 ① 유효 끝 뒤 1년이 지난 끝난 배정을 스캐너 세션과 함께 지우고 파기 기록을 남긴다', async () => {
  const due = await assignment({ validUntilDaysAgo: 367, status: 'ENDED' });
  const kept = [
    await assignment({ validUntilDaysAgo: 360, status: 'ENDED' }),
    await assignment({ validUntilDaysAgo: 367, status: 'ASSIGNED' }),
    await assignment({ validUntilDaysAgo: 400, status: 'REVOKED', accountId: await account({ openHold: true }) }),
  ];
  await run('staff-assignment-purge');
  expect(await idsIn('staff_assignment')).toEqual([...kept].sort());
  expect((await s.admin.query('select 1 from scanner_session')).rowCount).toBe(3);
  expect(await records()).toEqual([['staff-assignment', [due]]]);
});

test('V-T32 부스 본인확인 대조 ① 대조한 지 1년 하루가 지난 기록만 지우고 파기 기록을 남긴다', async () => {
  const booth = async (days: number, accountId: string = randomUUID()) => {
    const id = randomUUID();
    await s.admin.query('insert into booth_reverification (id, account_id, ticket_id, verification_id, ci_matched, created_at, expires_at) values ($1, $2, $3, $4, true, $5, $5)', [id, accountId, randomUUID(), randomUUID(), ago(days)]);
    return id;
  };
  const due = await booth(368);
  const kept = [await booth(364), await booth(400, await account({ openHold: true }))];
  await run('booth-reverification-purge');
  expect(await idsIn('booth_reverification')).toEqual([...kept].sort());
  expect(await records()).toEqual([['booth-reverification', [due]]]);
});
