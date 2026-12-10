// F-07-13 SCR-020 '내 계정'의 파트너 보안 경로 통합 시험(실제 PostgreSQL 18·Valkey 8.1).
// 계획 §검증의 '실제 PostgreSQL·Valkey·Drizzle·0042 적용'을 채운다. 메모리 저장소가 아니라 Drizzle 저장소로
// 재인증 → 인증 앱 다시 등록 → 복구 코드 10개 → 로그인 2단계(TOTP 시간 칸·재사용·복구 코드 한 번) →
// 복구 코드 다시 만들기(409) → 기기 목록·끊기(LOGOUT 사건·404 토큰 미소비) → 패스키 요소 요구를 돈다.
// Docker가 없으면 건너뛰지 않고 실패한다(vitest.integration.config.mjs).
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createDatabase, createHotRedis, ensureOutboxPartitions, fakeClock, type Database, type HotRedis } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateIdentity } from '../scripts/migrate.mjs';
import { DrizzleAdminAccountStore } from '../src/modules/admin/adapters/db/drizzle-admin-account-store.js';
import { JoseAdminReauthVerifier } from '../src/modules/admin/adapters/jose-admin-reauth-verifier.js';
import { JoseAdminTokenSigner } from '../src/modules/admin/adapters/jose-admin-token-signer.js';
import { LocalPepper } from '../src/modules/admin/adapters/local-pepper.js';
import { LocalTotpSeedCipher } from '../src/modules/admin/adapters/local-totp-seed-cipher.js';
import { Pbkdf2AdminPasswords } from '../src/modules/admin/adapters/pbkdf2-admin-passwords.js';
import { RedisLoginCounters } from '../src/modules/admin/adapters/redis-login-counters.js';
import { RedisPasskeyChallenges } from '../src/modules/admin/adapters/redis-passkey-challenges.js';
import { SimpleWebAuthnCeremonies } from '../src/modules/admin/adapters/simple-webauthn.js';
import { LoginSecondStep } from '../src/modules/admin/application/login-second-step.js';
import { pairRefOf } from '../src/modules/admin/application/login-password-step.js';
import { ManageAccountSecurity } from '../src/modules/admin/application/manage-account-security.js';
import { ReauthenticateAdmin } from '../src/modules/admin/application/reauthenticate-admin.js';
import { RecordAdminLoginSuccess } from '../src/modules/admin/application/record-login-success.js';
import { BeginTotpEnrollment, ConfirmTotpEnrollment } from '../src/modules/admin/application/totp-enrollment.js';
import { DEFAULT_ADMIN_AUTH_CONFIG } from '../src/modules/admin/domain/auth-config.js';
import { relyingPartiesOf } from '../src/modules/admin/domain/passkey.js';
import { base32Decode, normalizeRecoveryCode, stepOf, totpAt } from '../src/modules/admin/domain/totp.js';
import { TokenKeyRing } from '../src/modules/session/index.js';
import { fanKey, ISSUER } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const PW = '봄비내리는월요일아침의커피한잔';
const IP = '203.0.113.20';
const clock = fakeClock({ now: Date.parse('2026-11-27T10:00:05+09:00') });

let pg: PostgresContainer;
let vk: ValkeyContainer;
let database: Database;
let redis: HotRedis;
let store: DrizzleAdminAccountStore;
let cipher: LocalTotpSeedCipher;
let passwords: Pbkdf2AdminPasswords;
let recovery: Pbkdf2AdminPasswords;
let counters: RedisLoginCounters;
let security: ManageAccountSecurity;
let step2: LoginSecondStep;
let reauth: ReauthenticateAdmin;

interface Account {
  id: string;
  email: string;
  seed: Buffer;
  recoveryCodes: string[];
}

beforeAll(async () => {
  [pg, vk] = await Promise.all([startPostgres(), startValkey()]);
  await migrateIdentity(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'identity-partner-account-security-it', max: 8 });
  await ensureOutboxPartitions(database, clock);
  redis = await createHotRedis({ url: vk.url });

  store = new DrizzleAdminAccountStore(database, clock);
  cipher = new LocalTotpSeedCipher(Buffer.alloc(32, 7));
  const pepper = new LocalPepper(new Map([[1, Buffer.alloc(32, 8)]]), 1);
  passwords = new Pbkdf2AdminPasswords(pepper, { iterations: 1_000 });
  recovery = new Pbkdf2AdminPasswords(pepper, { iterations: 1_000, context: 'admin-rc-v1' });
  counters = new RedisLoginCounters(redis);
  const fan = await fanKey();
  const admin = await fanKey();
  const ring = await TokenKeyRing.fromEnv({ PEAKET_ENV: 'ci', PEAKET_FAN_TOKEN_KEY: JSON.stringify(fan.privateJwk), PEAKET_ADMIN_TOKEN_KEY: JSON.stringify({ ...admin.privateJwk, kid: 'admin-f0713-it' }) });
  const signer = new JoseAdminTokenSigner(ring, ISSUER);
  const verifier = new JoseAdminReauthVerifier(ring, ISSUER, clock);
  const rps = relyingPartiesOf({ partner: 'https://partner.peaket.example', ops: 'https://console.peaket.example' }, { env: 'ci' });
  const signals = { failure: () => {}, alert: () => {}, reauthIssued: () => {} };
  step2 = new LoginSecondStep(store, counters, cipher, recovery, new RecordAdminLoginSuccess(store, counters, clock), signer, signals, DEFAULT_ADMIN_AUTH_CONFIG, clock);
  reauth = new ReauthenticateAdmin(store, counters, passwords, cipher, new RedisPasskeyChallenges(redis), new SimpleWebAuthnCeremonies(), rps, signer, signals, DEFAULT_ADMIN_AUTH_CONFIG, clock);
  security = new ManageAccountSecurity(store, store, store, store, verifier, cipher, recovery, clock);
}, 120_000);

afterAll(async () => {
  await redis?.close();
  await database?.close();
  pg?.stop();
  vk?.stop();
});

const q = async <R>(sql: string, params: unknown[] = []): Promise<R[]> => (await database.pool.query(sql, params)).rows as R[];
const tokenHash = (token: string) => createHash('sha256').update(token).digest();

async function makeAccount(role: 'partner_admin' | 'partner_member' = 'partner_admin'): Promise<Account> {
  const id = randomUUID();
  const email = `f0713.${randomBytes(4).toString('hex')}@stella.example`;
  await store.create({ id, role, email, status: 'ACTIVE', promoterId: '0190f3a1-7c2e-7a00-8000-00000000f131', displayName: '보안 담당', now: clock.now() });
  await store.setPassword({ id, phc: await passwords.hash(id, PW), breachCheckedAt: clock.now(), now: clock.now() });
  const { otpauthUri } = await new BeginTotpEnrollment(store, cipher).run({ accountId: id, now: clock.now() });
  const seed = base32Decode(new URL(otpauthUri).searchParams.get('secret')!);
  const { recoveryCodes } = await new ConfirmTotpEnrollment(store, cipher, recovery, clock).run({ accountId: id, code: totpAt(seed, stepOf(clock.now())) });
  return { id, email, seed, recoveryCodes };
}

async function makeSession(accountId: string, pair: string, deviceLabel: string | null): Promise<string> {
  const id = randomUUID();
  await store.createSession({ id, accountId, aud: 'partner', refreshHash: randomBytes(32), refreshFamily: id, pairRef: pair, deviceLabel, createdAt: clock.now(), absoluteExpiresAt: clock.now() + 24 * 60 * 60_000, idleExpiresAt: clock.now() + 60 * 60_000 }, 5);
  return id;
}

async function issueReauth(a: Account, sid: string, act: 'ACCOUNT_SECURITY' | 'PAYOUT_ACCOUNT' = 'ACCOUNT_SECURITY'): Promise<string> {
  clock.advance(30_000);
  const out = await reauth.start({ aud: 'partner', accountId: a.id, sessionId: sid, act, password: PW, code: totpAt(a.seed, stepOf(clock.now())), withPasskey: false, ip: IP });
  if (out.kind !== 'DONE') throw new Error(`재인증이 토큰을 주지 않았다: ${out.kind}`);
  return out.reauthToken;
}

async function loginStepOf(a: Account, deviceId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await store.createLoginStep({ id: randomUUID(), accountId: a.id, tokenHash: tokenHash(token), aud: 'partner', pairRef: pairRefOf(IP, deviceId), createdAt: clock.now(), expiresAt: clock.now() + 300_000 });
  return token;
}

async function loginSecond(a: Account, code: string, deviceId: string) {
  return step2.run({ aud: 'partner', loginStep: await loginStepOf(a, deviceId), code, ip: IP, deviceId, deviceLabel: 'Chrome · Windows' });
}

const wrongCode = (seed: Buffer): string => {
  const current = totpAt(seed, stepOf(clock.now()));
  return String((Number(current) + 1) % 1_000_000).padStart(6, '0');
};

describe('F-07-13 파트너 내 계정 보안(PostgreSQL·Valkey·Drizzle)', () => {
  test('I-T53 ③ F-07-13 T1-① [ASVS v5.0.0-6.3.3] 인증 앱 다시 등록은 재인증 뒤 대기 시드를 그 세션에 묶고, 확인 전 기존 시드·복구 코드를 바꾸지 않으며, 확인 뒤 새 시드·복구 코드 10개로 한 트랜잭션에 바꾼다', async () => {
    const a = await makeAccount();
    const sid = await makeSession(a.id, 'a'.repeat(32), 'Chrome · Windows');
    const oldSeed = Buffer.from(a.seed);
    const oldCodes = [...a.recoveryCodes];
    const token = await issueReauth(a, sid);

    const begin = await security.beginTotp({ aud: 'partner', accountId: a.id, sessionId: sid, reauthToken: token });
    const newSeed = base32Decode(new URL(begin.otpauthUri).searchParams.get('secret')!);
    expect(new URL(begin.otpauthUri).searchParams.get('issuer')).toBe('PEAKET');
    const pending = await q<{ totp_seed_enc: Buffer; totp_pending_enc: Buffer; totp_pending_session_id: string; totp_pending_failures: number }>(
      'select totp_seed_enc, totp_pending_enc, totp_pending_session_id, totp_pending_failures from admin_account where id = $1',
      [a.id],
    );
    expect((await cipher.decrypt(a.id, pending[0]!.totp_seed_enc)).equals(oldSeed)).toBe(true);
    expect((await cipher.decrypt(a.id, pending[0]!.totp_pending_enc)).equals(newSeed)).toBe(true);
    expect(pending[0]).toMatchObject({ totp_pending_session_id: sid, totp_pending_failures: 0 });

    // 틀린 코드는 새 대기 시드의 실패 수만 올리고 기존 시드·복구 코드는 그대로다(계정 잠금 수와 섞지 않는다)
    await expect(security.confirmTotp({ accountId: a.id, sessionId: sid, code: wrongCode(newSeed) })).rejects.toMatchObject({ code: 'CODE_INVALID', remainingAttempts: 4 });
    const failed = await q<{ second_factor_failures: number; lock_kind: string; failed_attempts: number; totp_pending_failures: number }>(
      'select second_factor_failures, lock_kind, failed_attempts, totp_pending_failures from admin_account where id = $1',
      [a.id],
    );
    expect(failed[0]).toMatchObject({ second_factor_failures: 0, lock_kind: 'NONE', failed_attempts: 0, totp_pending_failures: 1 });
    expect((await cipher.decrypt(a.id, (await store.getTotp(a.id))!.seedEnc!)).equals(oldSeed)).toBe(true);

    const step = stepOf(clock.now());
    const confirmed = await security.confirmTotp({ accountId: a.id, sessionId: sid, code: totpAt(newSeed, step) });
    expect(confirmed.recoveryCodes).toHaveLength(10);
    expect(new Set(confirmed.recoveryCodes).size).toBe(10);
    const row = await q<{ totp_seed_enc: Buffer; totp_pending_enc: Buffer | null; totp_pending_session_id: string | null; totp_pending_failures: number; totp_last_step: string }>(
      'select totp_seed_enc, totp_pending_enc, totp_pending_session_id, totp_pending_failures, totp_last_step from admin_account where id = $1',
      [a.id],
    );
    expect(row[0]).toMatchObject({ totp_pending_enc: null, totp_pending_session_id: null, totp_pending_failures: 0, totp_last_step: String(step) });
    expect((await cipher.decrypt(a.id, row[0]!.totp_seed_enc)).equals(newSeed)).toBe(true);
    expect(await store.listRecoveryCodes(a.id)).toHaveLength(10);
    expect(await security.settings(a.id)).toEqual({ totpRegistered: true, recoveryCodesRemaining: 10, passkeyCount: 0, sessionLimit: 2 });
    // 옛 복구 코드 10개는 하나도 남지 않는다
    const newRows = await store.listRecoveryCodes(a.id);
    for (const old of oldCodes) {
      let found = false;
      for (const r of newRows) if (await recovery.verify(a.id, normalizeRecoveryCode(old)!, r.phc)) found = true;
      expect(found, `옛 복구 코드가 남아 있다: ${old}`).toBe(false);
    }

    // 확인 전 옛 TOTP는 로그인되고, 확인 뒤 옛 TOTP는 새 시드에 맞지 않아 실패한다
    clock.advance(30_000);
    expect(await loginSecond(a, totpAt(oldSeed, stepOf(clock.now())), 'dev-old-totp')).toMatchObject({ kind: 'CODE_INVALID' });
    const ok = await loginSecond(a, totpAt(newSeed, stepOf(clock.now())), 'dev-new-totp');
    expect(ok.kind).toBe('DONE');
    // 같은 시간 칸 코드는 새 로그인 단계에서도 다시 쓰지 못한다
    expect(await loginSecond(a, totpAt(newSeed, stepOf(clock.now())), 'dev-reuse-totp')).toMatchObject({ kind: 'CODE_INVALID' });

    // 새 복구 코드는 한 번만 쓰이고, 옛 복구 코드는 쓰이지 못한다
    const recoveryCode = confirmed.recoveryCodes[0]!;
    expect((await loginSecond(a, recoveryCode, 'dev-new-rc')).kind).toBe('DONE');
    expect(await loginSecond(a, recoveryCode, 'dev-reuse-rc')).toMatchObject({ kind: 'CODE_INVALID' });
    expect(await loginSecond(a, oldCodes[0]!, 'dev-old-rc')).toMatchObject({ kind: 'CODE_INVALID' });
    expect((await security.settings(a.id)).recoveryCodesRemaining).toBe(9);
  });

  test('I-T53 ③ F-07-13 T1-② TOTP는 지금 30초 칸만 받고 같은 칸·이전 칸·다음 칸 코드는 재사용되지 않는다', async () => {
    const a = await makeAccount();
    // 등록 때 적은 마지막 칸을 지워 창 경계만 본다(등록 확인의 재사용 차단은 T1-①이 본다)
    await q('update admin_account set totp_last_step = null where id = $1', [a.id]);
    const step = stepOf(clock.now());
    expect(await loginSecond(a, totpAt(a.seed, step - 1), 'dev-prev')).toMatchObject({ kind: 'CODE_INVALID' });
    expect(await loginSecond(a, totpAt(a.seed, step + 1), 'dev-next')).toMatchObject({ kind: 'CODE_INVALID' });
    expect((await loginSecond(a, totpAt(a.seed, step), 'dev-now')).kind).toBe('DONE');
    // 같은 칸은 새 단계에서도 한 번만
    expect(await loginSecond(a, totpAt(a.seed, step), 'dev-same')).toMatchObject({ kind: 'CODE_INVALID' });
    // 다음 30초 칸은 새 코드로 통과한다
    clock.advance(30_000);
    expect((await loginSecond(a, totpAt(a.seed, stepOf(clock.now())), 'dev-next-window')).kind).toBe('DONE');
  });

  test('I-T53 ③ F-07-13 T1-③ [ASVS v5.0.0-6.4.4] 복구 코드 다시 만들기는 새 10개를 주고 옛 코드를 모두 지우며, 인증 앱이 등록되지 않은 계정은 409 totp-not-registered다', async () => {
    const a = await makeAccount();
    const sid = await makeSession(a.id, 'b'.repeat(32), 'Chrome · Windows');
    const token = await issueReauth(a, sid);
    const recreated = await security.recreateRecoveryCodes({ aud: 'partner', accountId: a.id, sessionId: sid, reauthToken: token });
    expect(recreated.recoveryCodes).toHaveLength(10);
    expect(new Set(recreated.recoveryCodes).size).toBe(10);
    expect((await security.settings(a.id)).recoveryCodesRemaining).toBe(10);
    const rows = await store.listRecoveryCodes(a.id);
    for (const old of a.recoveryCodes) {
      let found = false;
      for (const r of rows) if (await recovery.verify(a.id, normalizeRecoveryCode(old)!, r.phc)) found = true;
      expect(found, `옛 복구 코드가 남아 있다: ${old}`).toBe(false);
    }

    // 재인증 토큰을 먼저 받은 뒤 시드를 지우면(등록되지 않은 계정) 토큰 검사를 지나 409가 된다
    const token2 = await issueReauth(a, sid);
    await q('update admin_account set totp_seed_enc = null where id = $1', [a.id]);
    await expect(security.recreateRecoveryCodes({ aud: 'partner', accountId: a.id, sessionId: sid, reauthToken: token2 })).rejects.toMatchObject({ code: 'TOTP_NOT_REGISTERED' });
    expect(await store.listRecoveryCodes(a.id)).toHaveLength(10);
  });

  test('I-T53 ③ F-07-13 T1-④ [ASVS v5.0.0-7.4.3] [ASVS v5.0.0-7.5.2] PostgreSQL에서 기기 목록은 pairRef마다 한 줄이고 기기 끊기는 재인증 토큰 소비·세션 종료·LOGOUT 사건을 한 트랜잭션에 하며 404는 토큰을 쓰지 않는다', async () => {
    const a = await makeAccount();
    const current = await makeSession(a.id, 'c'.repeat(32), 'Chrome · Windows');
    const sameDevice = await makeSession(a.id, 'c'.repeat(32), 'Chrome · Windows');
    const tablet = await makeSession(a.id, 'd'.repeat(32), 'Safari · iPad');
    const list = await security.listSessions({ aud: 'partner', accountId: a.id, sessionId: current });
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ sessionId: current, deviceName: 'Chrome · Windows', current: true, otherSessions: 1 });
    expect(list[1]).toMatchObject({ sessionId: tablet, deviceName: 'Safari · iPad', current: false, otherSessions: 0 });
    for (const row of list) expect(Object.keys(row).sort()).toEqual(['current', 'deviceName', 'lastActiveAt', 'otherSessions', 'sessionId']);

    // 없는 ID 404는 토큰을 쓰지 않는다: 같은 토큰으로 다음 유효 대상이 204가 된다
    const token1 = await issueReauth(a, current);
    await expect(security.endSession({ aud: 'partner', accountId: a.id, sessionId: current, reauthToken: token1, targetSessionId: randomUUID() })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    expect(await security.endSession({ aud: 'partner', accountId: a.id, sessionId: current, reauthToken: token1, targetSessionId: tablet })).toEqual({ ended: 1 });
    const ended = await q<{ termination_reason: string | null; device_label: string | null }>('select termination_reason, device_label from admin_session where id = $1', [tablet]);
    expect(ended[0]).toEqual({ termination_reason: 'LOGOUT', device_label: null });
    expect(await q<{ payload: Buffer }>("select payload from outbox where topic = 'control.sessions-terminated' and msg_key = $1 order by seq", [a.id])).toHaveLength(1);
    expect(JSON.parse((await q<{ payload: Buffer }>("select payload from outbox where topic = 'control.sessions-terminated' and msg_key = $1", [a.id]))[0]!.payload.toString('utf8'))).toMatchObject({ accountId: a.id, sessionId: tablet, reason: 'LOGOUT' });

    // 같은 기기의 다른 로그인만 끝내고 지금 세션은 남긴다
    const token2 = await issueReauth(a, current);
    expect(await security.endSession({ aud: 'partner', accountId: a.id, sessionId: current, reauthToken: token2, targetSessionId: sameDevice })).toEqual({ ended: 1 });
    expect((await q<{ terminated_at: Date | null }>('select terminated_at from admin_session where id = $1', [current]))[0]!.terminated_at).toBeNull();
    expect((await q<{ device_label: string | null }>('select device_label from admin_session where id = $1', [sameDevice]))[0]!.device_label).toBeNull();

    // 지금 기기 줄에 다른 로그인이 없으면 404이고 토큰을 쓰지 않는다
    const token3 = await issueReauth(a, current);
    await expect(security.endSession({ aud: 'partner', accountId: a.id, sessionId: current, reauthToken: token3, targetSessionId: current })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    const other = await makeSession(a.id, 'e'.repeat(32), 'Firefox · Linux');
    expect(await security.endSession({ aud: 'partner', accountId: a.id, sessionId: current, reauthToken: token3, targetSessionId: other })).toEqual({ ended: 1 });

    // 다른 계정·모양 틀린 ID도 같은 404이고 그 세션은 살아 있다
    const b = await makeAccount('partner_member');
    const theirs = await makeSession(b.id, 'f'.repeat(32), 'Chrome · Windows');
    const token4 = await issueReauth(a, current);
    await expect(security.endSession({ aud: 'partner', accountId: a.id, sessionId: current, reauthToken: token4, targetSessionId: theirs })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    await expect(security.endSession({ aud: 'partner', accountId: a.id, sessionId: current, reauthToken: token4, targetSessionId: 'not-a-uuid' })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    expect((await q<{ terminated_at: Date | null }>('select terminated_at from admin_session where id = $1', [theirs]))[0]!.terminated_at).toBeNull();
    expect(await security.listSessions({ aud: 'partner', accountId: a.id, sessionId: current })).toEqual([expect.objectContaining({ sessionId: current, current: true, otherSessions: 0 })]);
  });

  test('I-T53 ③ F-07-13 T1-⑤ [ASVS v5.0.0-6.3.3] 확인 코드는 5번째까지 422 reauth-code-invalid(남은 수)이고 6번째에 410 totp-enrollment-invalid이며 옛 인증 앱은 그대로 로그인된다', async () => {
    const a = await makeAccount();
    const sid = await makeSession(a.id, '1'.repeat(32), 'Chrome · Windows');
    const token = await issueReauth(a, sid);
    await security.beginTotp({ aud: 'partner', accountId: a.id, sessionId: sid, reauthToken: token });
    const pending = (await store.getTotp(a.id))!;
    const pendingSeed = await cipher.decrypt(a.id, pending.pendingEnc!);
    for (let i = 1; i <= 5; i++) {
      await expect(security.confirmTotp({ accountId: a.id, sessionId: sid, code: wrongCode(pendingSeed) })).rejects.toMatchObject({ code: 'CODE_INVALID', remainingAttempts: 5 - i });
    }
    await expect(security.confirmTotp({ accountId: a.id, sessionId: sid, code: wrongCode(pendingSeed) })).rejects.toMatchObject({ code: 'ENROLLMENT_INVALID' });
    const row = await q<{ totp_pending_enc: Buffer | null; totp_pending_session_id: string | null; totp_pending_failures: number; second_factor_failures: number; lock_kind: string }>(
      'select totp_pending_enc, totp_pending_session_id, totp_pending_failures, second_factor_failures, lock_kind from admin_account where id = $1',
      [a.id],
    );
    expect(row[0]).toMatchObject({ totp_pending_enc: null, totp_pending_session_id: null, totp_pending_failures: 0, second_factor_failures: 0, lock_kind: 'NONE' });
    // 대기 시드를 버려도 옛 인증 앱은 살아 있다
    clock.advance(30_000);
    expect((await loginSecond(a, totpAt(a.seed, stepOf(clock.now())), 'dev-old-still')).kind).toBe('DONE');
  });

  test('I-T53 ③ F-07-13 T1-⑥ [ASVS v5.0.0-7.5.1] 재인증 토큰은 그 세션·그 작업 묶음·한 번만 쓰이며, 패스키가 있는 계정은 passkey 요소 없는 토큰으로 인증 앱을 바꾸지 못한다', async () => {
    const a = await makeAccount();
    const sid1 = await makeSession(a.id, '2'.repeat(32), 'Chrome · Windows');
    const sid2 = await makeSession(a.id, '3'.repeat(32), 'Safari · iPad');

    // 다른 세션에서 쓴 토큰은 거절한다
    const forSid1 = await issueReauth(a, sid1);
    await expect(security.beginTotp({ aud: 'partner', accountId: a.id, sessionId: sid2, reauthToken: forSid1 })).rejects.toMatchObject({ code: 'REAUTH_REQUIRED' });
    // 다른 작업 묶음 토큰도 거절한다
    const payout = await issueReauth(a, sid2, 'PAYOUT_ACCOUNT');
    await expect(security.beginTotp({ aud: 'partner', accountId: a.id, sessionId: sid2, reauthToken: payout })).rejects.toMatchObject({ code: 'REAUTH_REQUIRED' });
    // 한 번 쓴 토큰은 다시 쓰지 못한다
    const once = await issueReauth(a, sid2);
    await security.beginTotp({ aud: 'partner', accountId: a.id, sessionId: sid2, reauthToken: once });
    await expect(security.beginTotp({ aud: 'partner', accountId: a.id, sessionId: sid2, reauthToken: once })).rejects.toMatchObject({ code: 'REAUTH_REQUIRED' });

    // 패스키가 있는 계정은 password·totp만 있는 토큰으로 바꾸지 못한다
    const withPasskeyAccount = await makeAccount();
    const sid3 = await makeSession(withPasskeyAccount.id, '4'.repeat(32), 'Chrome · Windows');
    const noPasskey = await issueReauth(withPasskeyAccount, sid3);
    const added = await store.addPasskey({ id: randomUUID(), accountId: withPasskeyAccount.id, credentialId: randomBytes(16), publicKey: Buffer.from('dummy'), signCount: 0, transports: [], deviceType: 'singleDevice', backedUp: false, aaguid: '00000000-0000-0000-0000-000000000000', name: '시험 패스키', createdAt: clock.now(), lastUsedAt: null }, 10, clock.now());
    expect(added).toBe('ADDED');
    expect(await security.settings(withPasskeyAccount.id)).toMatchObject({ passkeyCount: 1 });
    await expect(security.beginTotp({ aud: 'partner', accountId: withPasskeyAccount.id, sessionId: sid3, reauthToken: noPasskey })).rejects.toMatchObject({ code: 'REAUTH_REQUIRED' });
    expect((await store.getTotp(withPasskeyAccount.id))!.pendingEnc).toBeNull();
  });
});
