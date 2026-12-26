// GET /v1/partner/auth/sessions/me를 실제 PostgreSQL·Drizzle 저장소로 본다(ADR-0508 결정 1, 계획 FEAT-partner-shell-account-2026-12-22 SA-01·SA-02).
// 메모리 저장소와 같은 답인지, 계정 상태가 바뀌면 실제 행을 보고 막는지가 대상이다. Docker가 없으면 건너뛰지 않고 실패한다.
import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import { createDatabase, createService, type Database, ensureOutboxPartitions, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migrateIdentity } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DrizzleAdminAccountStore } from '../src/modules/admin/adapters/db/drizzle-admin-account-store.js';
import { JoseAdminTokenSigner } from '../src/modules/admin/adapters/jose-admin-token-signer.js';
import { LocalPepper } from '../src/modules/admin/adapters/local-pepper.js';
import { LocalTotpSeedCipher } from '../src/modules/admin/adapters/local-totp-seed-cipher.js';
import { loadPolicyLists } from '../src/modules/admin/adapters/word-list-files.js';
import { GetAdminAuthz } from '../src/modules/admin/application/get-admin-authz.js';
import { DEFAULT_ADMIN_AUTH_CONFIG } from '../src/modules/admin/domain/auth-config.js';
import { JoseTokenSigner, TokenKeyRing } from '../src/modules/session/index.js';
import { HmacIdentityHashers } from '../src/modules/verification/index.js';
import { fanKey, ISSUER, recordingSignals, testAgency, testDeviceRefs } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const clock = fakeClock({ now: Date.parse('2026-12-22T03:00:00Z') });
let pg: PostgresContainer;
let database: Database;
let store: DrizzleAdminAccountStore;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateIdentity(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'identity-partner-session-self-it', max: 4 });
  await ensureOutboxPartitions(database, clock);
  store = new DrizzleAdminAccountStore(database, clock);
  const guard = new GetAdminAuthz(store, store, clock);
  const fan = await fanKey();
  const admin = await fanKey();
  const keys = await TokenKeyRing.fromEnv({ PEAKET_ENV: 'ci', PEAKET_FAN_TOKEN_KEY: JSON.stringify(fan.privateJwk), PEAKET_ADMIN_TOKEN_KEY: JSON.stringify({ ...admin.privateJwk, kid: 'admin-sa01-it' }) });
  svc = await createService({
    name: 'identity-svc',
    module: AppModule.register({
      database,
      session: { signer: new JoseTokenSigner(keys, ISSUER), keys, deviceRefs: testDeviceRefs(), signals: recordingSignals() },
      verification: { provider: testAgency(clock), hashers: HmacIdentityHashers.single(Buffer.alloc(32, 4), Buffer.alloc(32, 5)) },
      admin: {
        config: DEFAULT_ADMIN_AUTH_CONFIG,
        lists: loadPolicyLists({}),
        pepper: new LocalPepper(new Map([[1, Buffer.alloc(32, 8)]]), 1),
        iterations: 1_000,
        breaches: { isBreached: async () => false },
        humanCheck: { verify: async () => 'OK' },
        signals: { failure: () => {}, alert: () => {} },
        totpCipher: new LocalTotpSeedCipher(Buffer.alloc(32, 7)),
        signer: new JoseAdminTokenSigner(keys, ISSUER),
      },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    adminAuthz: { getAdminAuthz: (q) => guard.getAdminAuthz(q) },
  });
}, 120_000);

afterAll(async () => {
  await svc?.close();
  await database?.close();
  pg?.stop();
});

test('SA-01 ④ SA-02 ⑤ 실제 DB의 계정 행에서 표시 이름·가린 이메일·역할을 읽어 주고, 그 행이 활성이 아니게 되면 401이다', async () => {
  const id = randomUUID();
  const sid = randomUUID();
  const email = `box.${randomBytes(4).toString('hex')}@haeoreum.example`;
  await store.create({ id, role: 'partner_member', email, status: 'ACTIVE', promoterId: '0190f3a1-7c2e-7a00-8000-0000000050a1', displayName: '박스오피스 🎫', now: clock.now() });
  await store.createSession(
    { id: sid, accountId: id, aud: 'partner', refreshHash: randomBytes(32), refreshFamily: sid, pairRef: 'a'.repeat(32), deviceLabel: null, createdAt: clock.now(), absoluteExpiresAt: clock.now() + 24 * 3_600_000, idleExpiresAt: clock.now() + 3_600_000 },
    5,
  );
  const me = () => svc.http.inject({ method: 'GET', url: '/v1/partner/auth/sessions/me', headers: { 'x-user-id': id, 'x-session-id': sid, 'x-user-aud': 'partner' } });

  const r = await me();
  expect(r.statusCode, r.payload).toBe(200);
  expect(r.headers['cache-control']).toBe('no-store');
  expect(JSON.parse(r.payload)).toStrictEqual({ displayName: '박스오피스 🎫', emailMasked: 'bo***@haeoreum.example', role: 'partner_member', accountKey: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/) });

  // 가드의 역할 캐시(5초) 안이라 처리기가 행을 다시 봐야 막힌다
  await database.pool.query("update admin_account set status = 'INVITED' where id = $1", [id]);
  expect((await me()).statusCode).toBe(401);
});
