// 본인확인 PostgreSQL 저장소 통합 시험(실제 PostgreSQL 18): 1인 1계정(ci_hmac UNIQUE), 토큰에 실을 값(docs/features/identity.md §5, I-T6).
import { createDatabase, type Database, ensureOutboxPartitions, systemClock } from '@peaket/platform';
import { decodeJwt } from 'jose';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migrateIdentity } from '../scripts/migrate.mjs';
import { DrizzleSessionStore } from '../src/modules/session/adapters/db/drizzle-session-store.js';
import { DrizzleVerificationStore } from '../src/modules/verification/adapters/db/drizzle-verification-store.js';
import { HmacIdentityHashers } from '../src/modules/verification/adapters/hmac-identity-hashers.js';
import { VerificationClaims } from '../src/modules/verification/adapters/verification-claims.js';
import { ConfirmVerification } from '../src/modules/verification/application/confirm-verification.js';
import { StartVerification } from '../src/modules/verification/application/start-verification.js';
import { agencyResult, kit, newKey, noClosure, testAgency } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let pg: PostgresContainer;
let database: Database;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateIdentity(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'identity-verification-test', max: 8 });
  await ensureOutboxPartitions(database, systemClock);
});

afterAll(async () => {
  await database?.close();
  pg?.stop();
});

async function setup() {
  const verifications = new DrizzleVerificationStore(database);
  const k = await kit(new DrizzleSessionStore(database, systemClock), { claims: new VerificationClaims(verifications) });
  const provider = testAgency(k.clock);
  const hashers = HmacIdentityHashers.single(Buffer.alloc(32, 4), Buffer.alloc(32, 5));
  return { k, start: new StartVerification(verifications, provider, noClosure, k.clock), confirm: new ConfirmVerification(verifications, provider, hashers, noClosure, k.clock) };
}

test('FR002_PostgreSQL에서도_본인확인뒤갱신토큰에ticket:buy와pid가실린다', async () => {
  const t = await setup();
  const s = await t.k.create.run({ idempotencyKey: newKey(), provider: 'kakao', providerUserId: `pv-${newKey().slice(0, 8)}`, email: null, deviceId: null });
  const st = await t.start.run({ accountId: s.accountId, purpose: 'FIRST', next: '/' });
  expect((await t.confirm.run({ accountId: s.accountId, verificationId: st.verificationId, providerResult: agencyResult(t.k.clock, st.verificationId, { person: `pg-${s.accountId}` }) })).status).toBe('VERIFIED');
  const r = await t.k.refresh.run({ refreshToken: s.refreshToken });
  if (r.result !== 'OK') throw new Error(r.result);
  expect(decodeJwt(r.accessToken)).toMatchObject({ scope: 'ticket:buy', pid: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) });
});

test('I-T6_같은사람이두계정에서동시에확정해도_한계정만본인확인된다', async () => {
  const t = await setup();
  const person = `race-${newKey().slice(0, 8)}`;
  const accounts = await Promise.all([1, 2].map(() => t.k.create.run({ idempotencyKey: newKey(), provider: 'naver', providerUserId: `pr-${newKey().slice(0, 8)}`, email: null, deviceId: null })));
  const attempts = await Promise.all(accounts.map((a) => t.start.run({ accountId: a.accountId, purpose: 'FIRST', next: '/' })));
  const results = await Promise.allSettled(accounts.map((a, i) => t.confirm.run({ accountId: a.accountId, verificationId: attempts[i]!.verificationId, providerResult: agencyResult(t.k.clock, attempts[i]!.verificationId, { person }) })));
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  // 늦은 쪽은 UNIQUE에 걸려도 500이 아니라 DUPLICATE_ACCOUNT(409)다
  expect(results.filter((r) => r.status === 'rejected').map((r) => (r as PromiseRejectedResult).reason.code)).toEqual(['DUPLICATE_ACCOUNT']);
  // 늦은 쪽은 한 번 다시 판정해 DUPLICATE_ACCOUNT로 마치고 다른 계정 시도 기록을 남긴다(BOT-020, 새 맥락 리뷰 중간 4)
  const late = accounts[results.findIndex((r) => r.status === 'rejected')]!;
  const lateAttempt = attempts[results.findIndex((r) => r.status === 'rejected')]!;
  const st = (await database.db.execute(`select status from verification_attempt where id = '${lateAttempt.verificationId}'`)).rows[0] as { status: string };
  expect(st.status).toBe('DUPLICATE_ACCOUNT');
  const rows = (await database.db.execute(`select count(*)::int as n from identity_conflict_attempt where attempted_account_id = '${late.accountId}'`)).rows[0] as { n: number };
  expect(rows.n).toBe(1);
  const n = (await database.db.execute(`select count(*)::int as n from identity_verification where account_id in ('${accounts[0]!.accountId}', '${accounts[1]!.accountId}')`)).rows[0] as { n: number };
  expect(n.n).toBe(1);
});

test('FR002_PostgreSQL에서UUID가아닌건ID는_500이아니라찾을수없음이다(새맥락리뷰)', async () => {
  const t = await setup();
  const { GetVerificationResult } = await import('../src/modules/verification/application/get-verification-result.js');
  const get = new GetVerificationResult(new DrizzleVerificationStore(database), t.k.clock);
  await expect(get.run({ accountId: '0190f3a1-7c2e-7a00-8000-000000000001', verificationId: 'abc' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(t.confirm.run({ accountId: '0190f3a1-7c2e-7a00-8000-000000000001', verificationId: 'abc', providerResult: {} })).rejects.toMatchObject({ code: 'NOT_FOUND' });
});

test('FR002_한계정의건둘을동시에확정해도_500없이둘다같은사람으로확정된다(새맥락리뷰)', async () => {
  const t = await setup();
  const s = await t.k.create.run({ idempotencyKey: newKey(), provider: 'google', providerUserId: `pd-${newKey().slice(0, 8)}`, email: null, deviceId: null });
  const [a, b] = await Promise.all([t.start.run({ accountId: s.accountId, purpose: 'FIRST', next: '/' }), t.start.run({ accountId: s.accountId, purpose: 'FIRST', next: '/' })]);
  const person = `same-${newKey().slice(0, 8)}`;
  const rs = await Promise.all([a, b].map((x) => t.confirm.run({ accountId: s.accountId, verificationId: x.verificationId, providerResult: agencyResult(t.k.clock, x.verificationId, { person }) })));
  expect(rs.map((r) => r.status)).toEqual(['VERIFIED', 'VERIFIED']);
});


test('I-T45_PostgreSQL에서도_기관장애로마친건은PROVIDER_DOWN으로남는다', async () => {
  const t = await setup();
  const s = await t.k.create.run({ idempotencyKey: newKey(), provider: 'kakao', providerUserId: `pdown-${newKey().slice(0, 8)}`, email: null, deviceId: null });
  const st = await t.start.run({ accountId: s.accountId, purpose: 'FIRST', next: '/' });
  await expect(t.confirm.run({ accountId: s.accountId, verificationId: st.verificationId, providerResult: agencyResult(t.k.clock, st.verificationId, { outcome: 'DOWN' }) })).rejects.toMatchObject({ code: 'PROVIDER_DOWN' });
  const row = (await database.db.execute(`select status, completed_at is not null as done from verification_attempt where id = '${st.verificationId}'`)).rows[0] as { status: string; done: boolean };
  expect(row).toEqual({ status: 'PROVIDER_DOWN', done: true });
});

test('I-T94 ② PostgreSQL에서도 CONTACT로 확인한 번호가 account.phone과 휴대폰 번호 수집 동의로 남는다(ADR-0503)', async () => {
  const t = await setup();
  const s = await t.k.create.run({ idempotencyKey: newKey(), provider: 'kakao', providerUserId: `pc-${newKey().slice(0, 8)}`, email: null, deviceId: null });
  const st = await t.start.run({ accountId: s.accountId, purpose: 'CONTACT', next: '/' });
  const r = await t.confirm.run({ accountId: s.accountId, verificationId: st.verificationId, providerResult: agencyResult(t.k.clock, st.verificationId, { person: `pc-${s.accountId}`, phone: '+82 10-2468-1357' }) });
  expect(r.status).toBe('VERIFIED');
  const acc = (await database.db.execute(`select phone from account where id = '${s.accountId}'`)).rows[0] as { phone: string | null };
  expect(acc.phone).toBe('01024681357');
  const c = (await database.db.execute(`select count(*)::int as n from consent where account_id = '${s.accountId}' and kind = 'PRIVACY_PHONE'`)).rows[0] as { n: number };
  expect(c.n).toBe(1);
  const p = (await database.db.execute(`select purpose from verification_attempt where id = '${st.verificationId}'`)).rows[0] as { purpose: string };
  expect(p.purpose).toBe('CONTACT');
});
