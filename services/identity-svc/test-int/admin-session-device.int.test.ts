// F-09-6-t2 S3 통합(RV-11a): 실제 PostgreSQL 18·Valkey 8.1에서 관리 로그인 2단계로 연 세션의 기기 이름(admin_session.device_label)이
// 계정 상세(ManageAdminAccounts.get → gRPC GetAdminAccount)의 browser·os로 나오는지 본다(계획 docs/review/plans/F-09-6-t2.md §3.3·§6 S3 ㉑-5).
// 정본: docs/features/identity.md §6 '상세의 세션 기기 칸·지정 시각·멱등 키 범위' ①, docs/data.md admin_session.device_label('브라우저 · 운영체제', 원문 없음).
// 기기 이름은 받는 층(admin-login.controller)이 User-Agent에서 deviceLabelOf로 만들어 2단계에 넘기는 것과 같게 넘긴다.
// Docker가 없으면 건너뛰지 않고 실패한다(vitest.integration.config.mjs).
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createDatabase, createHotRedis, ensureOutboxPartitions, fakeClock, type Database, type HotRedis } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateIdentity } from '../scripts/migrate.mjs';
import { DrizzleAdminAccountStore } from '../src/modules/admin/adapters/db/drizzle-admin-account-store.js';
import { JoseAdminTokenSigner } from '../src/modules/admin/adapters/jose-admin-token-signer.js';
import { LocalPepper } from '../src/modules/admin/adapters/local-pepper.js';
import { LocalTotpSeedCipher } from '../src/modules/admin/adapters/local-totp-seed-cipher.js';
import { Pbkdf2AdminPasswords } from '../src/modules/admin/adapters/pbkdf2-admin-passwords.js';
import { RedisLoginCounters } from '../src/modules/admin/adapters/redis-login-counters.js';
import { pairRefOf } from '../src/modules/admin/application/login-password-step.js';
import { LoginSecondStep } from '../src/modules/admin/application/login-second-step.js';
import { ManageAdminAccounts } from '../src/modules/admin/application/manage-admin-accounts.js';
import { RecordAdminLoginSuccess } from '../src/modules/admin/application/record-login-success.js';
import { BeginTotpEnrollment, ConfirmTotpEnrollment } from '../src/modules/admin/application/totp-enrollment.js';
import { DEFAULT_ADMIN_AUTH_CONFIG } from '../src/modules/admin/domain/auth-config.js';
import { base32Decode, stepOf, totpAt } from '../src/modules/admin/domain/totp.js';
import { deviceLabelOf, TokenKeyRing } from '../src/modules/session/index.js';
import { fanKey, ISSUER } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const PW = '겨울바다를건너는느린배한척';
const IP = '203.0.113.78';
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FIREFOX_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.6; rv:133.0) Gecko/20100101 Firefox/133.0';
const clock = fakeClock({ now: Date.parse('2026-12-08T10:00:05+09:00') });

let pg: PostgresContainer;
let vk: ValkeyContainer;
let database: Database;
let redis: HotRedis;
let store: DrizzleAdminAccountStore;
let cipher: LocalTotpSeedCipher;
let passwords: Pbkdf2AdminPasswords;
let recovery: Pbkdf2AdminPasswords;
let step2: LoginSecondStep;
let manage: ManageAdminAccounts;

beforeAll(async () => {
  [pg, vk] = await Promise.all([startPostgres(), startValkey()]);
  await migrateIdentity(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'identity-admin-session-device-it', max: 8 });
  await ensureOutboxPartitions(database, clock);
  redis = await createHotRedis({ url: vk.url });
  store = new DrizzleAdminAccountStore(database, clock);
  cipher = new LocalTotpSeedCipher(Buffer.alloc(32, 7));
  const pepper = new LocalPepper(new Map([[1, Buffer.alloc(32, 8)]]), 1);
  passwords = new Pbkdf2AdminPasswords(pepper, { iterations: 1_000 });
  recovery = new Pbkdf2AdminPasswords(pepper, { iterations: 1_000, context: 'admin-rc-v1' });
  const counters = new RedisLoginCounters(redis);
  const fan = await fanKey();
  const admin = await fanKey();
  const ring = await TokenKeyRing.fromEnv({ PEAKET_ENV: 'ci', PEAKET_FAN_TOKEN_KEY: JSON.stringify(fan.privateJwk), PEAKET_ADMIN_TOKEN_KEY: JSON.stringify({ ...admin.privateJwk, kid: 'admin-f096t2-it' }) });
  const signals = { failure: () => {}, alert: () => {}, reauthIssued: () => {} };
  step2 = new LoginSecondStep(store, counters, cipher, recovery, new RecordAdminLoginSuccess(store, counters, clock), new JoseAdminTokenSigner(ring, ISSUER), signals, DEFAULT_ADMIN_AUTH_CONFIG, clock);
  manage = new ManageAdminAccounts(store, clock);
}, 120_000);

afterAll(async () => {
  await redis?.close();
  await database?.close();
  pg?.stop();
  vk?.stop();
});

const q = async <R>(sql: string, params: unknown[] = []): Promise<R[]> => (await database.pool.query(sql, params)).rows as R[];

async function opsAccount(): Promise<{ id: string; seed: Buffer }> {
  const id = randomUUID();
  await store.create({ id, role: 'operator', email: `f096t2.${randomBytes(4).toString('hex')}@peaket.example`, status: 'ACTIVE', displayName: '기기 확인', now: clock.now() });
  await store.setPassword({ id, phc: await passwords.hash(id, PW), breachCheckedAt: clock.now(), now: clock.now() });
  const { otpauthUri } = await new BeginTotpEnrollment(store, cipher).run({ accountId: id, now: clock.now() });
  const seed = base32Decode(new URL(otpauthUri).searchParams.get('secret')!);
  await new ConfirmTotpEnrollment(store, cipher, recovery, clock).run({ accountId: id, code: totpAt(seed, stepOf(clock.now())) });
  return { id, seed };
}

/** 1단계를 통과한 로그인 단계 행을 두고(비밀번호 단계는 이 시험의 대상이 아니다) 실제 2단계로 세션을 연다 */
async function loginSecondStep(a: { id: string; seed: Buffer }, userAgent: string, deviceId: string): Promise<string> {
  clock.advance(30_000);
  const token = randomBytes(32).toString('base64url');
  await store.createLoginStep({ id: randomUUID(), accountId: a.id, tokenHash: createHash('sha256').update(token).digest(), aud: 'ops', pairRef: pairRefOf(IP, deviceId), createdAt: clock.now(), expiresAt: clock.now() + 300_000 });
  const out = await step2.run({ aud: 'ops', loginStep: token, code: totpAt(a.seed, stepOf(clock.now())), ip: IP, deviceId, userAgent, deviceLabel: deviceLabelOf(userAgent) });
  if (out.kind !== 'DONE') throw new Error(`로그인 2단계가 끝나지 않았다: ${out.kind}`);
  return out.sessionId;
}

describe('BOT-152 ㉑ 계정 상세의 세션 기기 칸(PostgreSQL, F-09-6-t2 S3)', () => {
  test('BOT-152 ㉑-5 PostgreSQL에서 로그인 2단계로 연 세션의 상세 browser·os가 나온다', async () => {
    // 관리 계정은 세션이 둘까지라(셋째 로그인이 가장 오래된 세션을 끝내고 기기 이름을 비운다) 계정 둘에 나눠 연다
    const a = await opsAccount();
    const b = await opsAccount();
    const chrome = await loginSecondStep(a, CHROME_UA, 'dev-chrome');
    const firefox = await loginSecondStep(a, FIREFOX_UA, 'dev-firefox');
    const unknown = await loginSecondStep(b, 'curl/8.5.0', 'dev-curl');
    // DB에는 원문이 아니라 화면용 기기 이름만 있다
    const rowsOf = (id: string) => q<{ id: string; device_label: string | null }>('select id, device_label from admin_session where admin_account_id = $1 order by created_at', [id]);
    expect(await rowsOf(a.id)).toEqual([
      { id: chrome, device_label: 'Chrome · Windows' },
      { id: firefox, device_label: 'Firefox · macOS' },
    ]);
    expect(await rowsOf(b.id)).toEqual([{ id: unknown, device_label: null }]);
    const got = await manage.get(a.id);
    expect(got).not.toBeNull();
    const byId = new Map(got!.sessions.map((s) => [s.sessionId, s]));
    expect(got!.sessions).toHaveLength(2);
    expect(byId.get(chrome)).toMatchObject({ sessionId: chrome, browser: 'Chrome', os: 'Windows' });
    expect(byId.get(firefox)).toMatchObject({ sessionId: firefox, browser: 'Firefox', os: 'macOS' });
    const other = await manage.get(b.id);
    expect(other!.sessions).toHaveLength(1);
    expect(other!.sessions[0]).toMatchObject({ sessionId: unknown, browser: '', os: '' });
    const wire = JSON.stringify([got, other]);
    for (const raw of [IP, 'Mozilla', '131.0.0.0', 'rv:133.0', 'curl']) expect(wire, raw).not.toContain(raw);
  });
});
