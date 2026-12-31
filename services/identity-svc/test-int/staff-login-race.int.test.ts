// 스태프 로그인과 계정 삭제가 겹칠 때(ADR-0490, docs/features/identity.md §2.1·§6.1)의 통합 시험. 실제 PostgreSQL 18에서 두 연결로 차례를 만든다.
// 삭제가 계정을 잠근 채 끝내지 않은 동안 로그인이 옛 계정을 찾고 잠금을 기다리게 한 뒤, 삭제를 끝낸다. 메모리 짝은 test/staff-login-race.test.ts다.
import { createDatabase, type Database, ensureOutboxPartitions, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migrateIdentity } from '../scripts/migrate.mjs';
import { DrizzleSessionStore } from '../src/modules/session/adapters/db/drizzle-session-store.js';
import { completeWithdrawal } from '../src/modules/session/application/withdraw-account.js';
import type { SessionTx } from '../src/modules/session/domain/ports.js';
import { kit, newKey } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let pg: PostgresContainer;
let logins: Database;
let deletions: Database;
const clock = fakeClock({ now: Date.parse('2026-12-31T03:00:00.000Z') });
const LOGIN_APP = 'identity-staff-race-login';

beforeAll(async () => {
  pg = await startPostgres();
  await migrateIdentity(pg.url);
  logins = createDatabase({ url: pg.url, applicationName: LOGIN_APP, max: 4 });
  deletions = createDatabase({ url: pg.url, applicationName: 'identity-staff-race-delete', max: 4 });
  await ensureOutboxPartitions(deletions, clock);
});

afterAll(async () => {
  await logins?.close();
  await deletions?.close();
  pg?.stop();
});

const q = async <R>(sql: string, params: unknown[] = []): Promise<R[]> => (await deletions.pool.query(sql, params)).rows as R[];
const waitingLogins = async () => (await q<{ n: number }>("select count(*)::int n from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock'", [LOGIN_APP]))[0]!.n;

/** 로그인이 잠금을 기다리는 것을 본 뒤에 change를 끝낸다 */
async function raced(sub: string, change: (tx: SessionTx, accountId: string) => Promise<unknown>) {
  const k = await kit(new DrizzleSessionStore(logins, clock), { clock });
  const login = () => k.create.run({ idempotencyKey: newKey(), provider: 'kakao', providerUserId: sub, email: `${sub}@example.test`, emailVerified: true, deviceId: null, accountKind: 'staff' });
  const before = await login();
  let changed!: () => void;
  const isChanged = new Promise<void>((resolve) => (changed = resolve));
  let finish!: () => void;
  const canFinish = new Promise<void>((resolve) => (finish = resolve));
  const deletion = new DrizzleSessionStore(deletions, clock).transaction(async (tx) => {
    await change(tx, before.accountId);
    changed();
    await canFinish;
  });
  await isChanged;
  const racing = login();
  // 기다리는 동안 거절돼도 처리되지 않은 거부로 새지 않게 결과를 먼저 잡아 둔다
  const outcome = racing.then(
    (session) => ({ session }),
    (error: unknown) => ({ error }),
  );
  await expect.poll(waitingLogins, { timeout: 30_000, interval: 50 }).toBe(1);
  finish();
  await deletion;
  return { before, outcome: await outcome, login };
}

const accountsOf = (sub: string) => q<{ kind: string; status: string }>('select kind, status from account where email = $1 or id in (select account_id from staff_login_provider where provider_user_id = $2) order by created_at', [`${sub}@example.test`, sub]);

test('I-T50 ADR-0490 찾은 뒤 잠그기 전에 삭제가 끝나면 다시 판단해 새 스태프 계정으로 로그인하고, 팬 계정도 지운 계정의 세션도 만들지 않는다', async () => {
  const t = await raced('race-deleted', (tx, accountId) => completeWithdrawal(tx, accountId, clock.now()));

  expect(t.outcome).toMatchObject({ session: { newAccount: true } });
  const { session } = t.outcome as { session: { accountId: string } };
  expect(session.accountId).not.toBe(t.before.accountId);
  expect(await accountsOf('race-deleted')).toEqual([{ kind: 'staff', status: 'ACTIVE' }]);
  expect(await q('select account_id from staff_login_provider where provider_user_id = $1', ['race-deleted'])).toEqual([{ account_id: session.accountId }]);
  expect(await q('select id from session where account_id = $1 and terminated_at is null', [t.before.accountId])).toEqual([]);
  expect(await q("select id from account where kind = 'fan'")).toEqual([]);
});

test('ADR-0490 정리가 시작돼 상태만 바뀌었으면 로그인을 거절하고 팬 계정도 새 스태프 계정도 만들지 않는다', async () => {
  const t = await raced('race-closing', async (tx, accountId) => {
    await tx.lockAccount(accountId);
    await tx.markClosure(accountId, 'UNDER_14', clock.now());
  });

  expect(t.outcome).toMatchObject({ error: { code: 'FAILED_PRECONDITION' } });
  expect(await accountsOf('race-closing')).toEqual([{ kind: 'staff', status: 'WITHDRAWAL_PENDING' }]);
  expect(await q("select id from account where kind = 'fan'")).toEqual([]);
});

test('ADR-0490 스태프 계정을 지우면 소셜 로그인 식별자도 지워 같은 사람이 새 스태프 계정으로 다시 시작할 수 있다', async () => {
  const k = await kit(new DrizzleSessionStore(logins, clock), { clock });
  const login = () => k.create.run({ idempotencyKey: newKey(), provider: 'kakao', providerUserId: 'deleted-staff', email: null, deviceId: null, accountKind: 'staff' });
  const before = await login();
  await new DrizzleSessionStore(deletions, clock).transaction((tx) => completeWithdrawal(tx, before.accountId, clock.now()));

  expect(await q('select provider_user_id from staff_login_provider where account_id = $1', [before.accountId])).toEqual([]);
  expect(await login()).toMatchObject({ newAccount: true });
});
