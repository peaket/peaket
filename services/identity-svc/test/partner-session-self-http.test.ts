// GET /v1/partner/auth/sessions/me: 파트너 콘솔 셸이 그리는 내 세션 정보(ADR-0508 결정 1, 계획 FEAT-partner-shell-account-2026-12-22 SA-01·SA-02).
// 서비스 뼈대를 실제로 띄워 HTTP로만 본다. 저장소는 포트를 구현한 메모리 저장소다. 쓰임새·처리기의 이름은 시험이 정하지 않는다.
import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import { GetMyPartnerAuthSessionResponse } from '@peaket/contracts/openapi/partner';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { JoseAdminTokenSigner } from '../src/modules/admin/adapters/jose-admin-token-signer.js';
import { LocalPepper } from '../src/modules/admin/adapters/local-pepper.js';
import { LocalTotpSeedCipher } from '../src/modules/admin/adapters/local-totp-seed-cipher.js';
import type { MemoryAdminAccountStore } from '../src/modules/admin/adapters/memory-admin-account-store.js';
import { loadPolicyLists } from '../src/modules/admin/adapters/word-list-files.js';
import { GetAdminAuthz } from '../src/modules/admin/application/get-admin-authz.js';
import { DEFAULT_ADMIN_AUTH_CONFIG } from '../src/modules/admin/domain/auth-config.js';
import { ADMIN_LOGIN_STORE, type AdminRole, type AdminStatus } from '../src/modules/admin/domain/ports.js';
import { JoseTokenSigner, TokenKeyRing } from '../src/modules/session/index.js';
import { HmacIdentityHashers } from '../src/modules/verification/index.js';
import { fanKey, ISSUER, recordingSignals, testAgency, testDeviceRefs } from './support.js';

const URL_ME = '/v1/partner/auth/sessions/me';
const PROMOTER = '0190f3a1-7c2e-7a00-8000-0000000050a1';
/** 계정 구분 값(ADR-0607). 원래 ID가 드러나지 않는 22자 */
const KEY = /^[A-Za-z0-9_-]{22}$/;
const clock = fakeClock({ now: Date.parse('2026-12-22T03:00:00Z') });
let svc: Awaited<ReturnType<typeof createService>>;
let store: MemoryAdminAccountStore;
let guard: GetAdminAuthz | undefined;
/** 역할 판정이 파트너가 아닌 역할을 준 계정(공용 가드의 역할 대조를 보려는 것) */
const judgedAs = new Map<string, string>();

beforeAll(async () => {
  const fan = await fanKey();
  const admin = await fanKey();
  const keys = await TokenKeyRing.fromEnv({ PEAKET_ENV: 'ci', PEAKET_FAN_TOKEN_KEY: JSON.stringify(fan.privateJwk), PEAKET_ADMIN_TOKEN_KEY: JSON.stringify({ ...admin.privateJwk, kid: 'admin-sa01' }) });
  svc = await createService({
    name: 'identity-svc',
    module: AppModule.register({
      memory: true,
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
    adminAuthz: { getAdminAuthz: async (q) => (judgedAs.has(q.adminAccountId) ? { valid: true, role: judgedAs.get(q.adminAccountId)! } : guard ? guard.getAdminAuthz(q) : { valid: false, role: '' }) },
  });
  store = svc.app.get<MemoryAdminAccountStore>(ADMIN_LOGIN_STORE);
  guard = new GetAdminAuthz(store, store, clock);
});
afterAll(async () => {
  await svc?.close();
});

interface Who {
  id: string;
  sid: string;
  email: string;
}

/** 계정 하나와 그 계정의 살아 있는 세션 하나 */
async function signedIn(role: AdminRole, email: string, displayName: string | null): Promise<Who> {
  const id = randomUUID();
  const sid = randomUUID();
  const partner = role === 'partner_admin' || role === 'partner_member';
  store.create({ id, role, email, status: 'ACTIVE', promoterId: partner ? PROMOTER : null, displayName, now: clock.now() });
  await store.createSession(
    { id: sid, accountId: id, aud: partner ? 'partner' : 'ops', refreshHash: randomBytes(32), refreshFamily: sid, pairRef: 'a'.repeat(32), deviceLabel: 'Chrome · Windows', createdAt: clock.now(), absoluteExpiresAt: clock.now() + 24 * 3_600_000, idleExpiresAt: clock.now() + 3_600_000 },
    5,
  );
  return { id, sid, email };
}
const me = (w: Who, extra: Record<string, string> = {}) => svc.http.inject({ method: 'GET', url: URL_ME, headers: { 'x-user-id': w.id, 'x-session-id': w.sid, 'x-user-aud': 'partner', ...extra } });
const typeOf = (r: { payload: string }) => String((JSON.parse(r.payload) as { type?: string }).type ?? '').replace(/^.*\//, '');

test('SA-01 ① 로그인한 계정의 표시 이름·가린 이메일·역할만 200으로 주고 캐시하지 않으며, 두 계정은 각자 자기 값을 받는다 [ASVS v5.0.0-8.2.2]', async () => {
  const admin = await signedIn('partner_admin', 'haneul.ops@haeoreum.example', '한하늘');
  const member = await signedIn('partner_member', 'ticket.desk@mirinae.example', '매표 담당');
  const a = await me(admin);
  expect(a.statusCode, a.payload).toBe(200);
  expect(a.headers['cache-control']).toBe('no-store');
  expect(JSON.parse(a.payload)).toStrictEqual({ displayName: '한하늘', emailMasked: 'ha***@haeoreum.example', role: 'partner_admin', accountKey: expect.stringMatching(KEY) });
  const b = await me(member);
  expect(b.statusCode, b.payload).toBe(200);
  expect(JSON.parse(b.payload)).toStrictEqual({ displayName: '매표 담당', emailMasked: 'ti***@mirinae.example', role: 'partner_member', accountKey: expect.stringMatching(KEY) });
});

test('SA-01 ② 본문과 머리에 이메일 원문·계정 ID·판매자 ID·세션 ID가 없고 본문은 계약 모양이다 [ASVS v5.0.0-14.2.6]', async () => {
  const w = await signedIn('partner_admin', 'raw.address@haeoreum.example', '원문 확인');
  const r = await me(w);
  expect(r.statusCode, r.payload).toBe(200);
  for (const secret of [w.email, 'raw.address', w.id, w.sid, PROMOTER]) {
    expect(r.payload).not.toContain(secret);
    expect(JSON.stringify(r.headers)).not.toContain(secret);
  }
  expect(GetMyPartnerAuthSessionResponse.parse(JSON.parse(r.payload))).toStrictEqual(JSON.parse(r.payload));
});

test('SA-01 ③ 표시 이름을 정하지 않은 계정은 displayName이 null이다(칸을 빼지 않는다)', async () => {
  const w = await signedIn('partner_member', 'ab@haeoreum.example', null);
  const r = await me(w);
  expect(r.statusCode, r.payload).toBe(200);
  expect(JSON.parse(r.payload)).toStrictEqual({ displayName: null, emailMasked: 'a***@haeoreum.example', role: 'partner_member', accountKey: expect.stringMatching(KEY) });
});

test('SA-02 ① 신원이 없거나, 없는 세션이거나, 관제 콘솔의 토큰이면 401이다 [ASVS v5.0.0-8.3.1]', async () => {
  expect((await svc.http.inject({ method: 'GET', url: URL_ME })).statusCode).toBe(401);
  const w = await signedIn('partner_admin', 'ended@haeoreum.example', '끝난 세션');
  expect((await me({ ...w, sid: randomUUID() })).statusCode).toBe(401);
  // 공용 가드는 다른 콘솔의 토큰(aud)을 역할을 보기 전에 401로 거절한다(packages/platform auth.ts)
  const ops = await signedIn('operator', 'operator@peaket.example', '운영자');
  expect((await me(ops, { 'x-user-aud': 'ops' })).statusCode).toBe(401);
  // 같은 서비스의 살아 있는 파트너 세션은 받는다(경로가 없어서 나는 거절이 아니다)
  expect((await me(w)).statusCode).toBe(200);
});

test('SA-02 ⑥ 역할 판정이 관제 역할이면 403이고 계정 값을 주지 않는다 [ASVS v5.0.0-8.3.1]', async () => {
  const w = await signedIn('partner_admin', 'operator.role@haeoreum.example', '역할이 다른 계정');
  judgedAs.set(w.id, 'operator');
  const r = await me(w);
  expect(r.statusCode, r.payload).toBe(403);
  expect(r.payload).not.toContain('역할이 다른 계정');
});

test.each<AdminStatus>(['INVITED', 'INVITE_EXPIRED', 'REMOVED'])('SA-02 ② 역할 판정이 캐시된 사이 계정이 %s가 되면 옛 값을 주지 않고 401이다 [ASVS v5.0.0-7.4.2]', async (status) => {
  const w = await signedIn('partner_admin', `gone-${status.toLowerCase()}@haeoreum.example`, '곧 사라질 계정');
  // 가드가 역할을 5초 기억한다(ADR-0172). 시계를 움직이지 않으므로 다음 요청은 처리기까지 닿는다
  expect((await me(w)).statusCode).toBe(200);
  const row = store.rowForTest(w.id);
  if (!row) throw new Error('계정 행이 없다');
  row.status = status;
  const r = await me(w);
  expect(r.statusCode, r.payload).toBe(401);
  expect(r.payload).not.toContain('곧 사라질 계정');
});

test('SA-02 ③ 비밀번호를 바꿔야 하는 세션도 200이다(로그아웃과 같다)', async () => {
  const w = await signedIn('partner_member', 'must.change@haeoreum.example', '비밀번호 바꿀 사람');
  store.setPasswordChangeRequired(w.id, true);
  const r = await me(w, { 'x-user-scope': 'password:change' });
  expect(r.statusCode, r.payload).toBe(200);
  expect(JSON.parse(r.payload)).toStrictEqual({ displayName: '비밀번호 바꿀 사람', emailMasked: 'mu***@haeoreum.example', role: 'partner_member', accountKey: expect.stringMatching(KEY) });
});

test('SA-02 ④ 계정 저장소에 닿지 못하면 503 admin-login-unavailable과 Retry-After 5이고 캐시하지 않는다', async () => {
  const w = await signedIn('partner_admin', 'store.down@haeoreum.example', '장애 확인');
  expect((await me(w)).statusCode).toBe(200);
  // 가드의 역할 판정은 캐시에 있다. 구현이 어느 읽기를 고르든 실패하게 저장소의 계정·세션 읽기를 모두 끊는다
  // type-escape: 저장소의 읽기 여럿을 이름으로 한꺼번에 끊는 장애 주입이라 포트 타입으로 좁힐 수 없다 SA-02
  const own = store as unknown as Record<string, unknown>;
  const names = Object.getOwnPropertyNames(Object.getPrototypeOf(store)).filter((n) => /^(find|get|list|read)/.test(n));
  expect(names).toContain('findLoginById');
  for (const n of names) own[n] = async () => Promise.reject(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));
  try {
    const r = await me(w);
    expect(r.statusCode, r.payload).toBe(503);
    expect(typeOf(r)).toBe('admin-login-unavailable');
    expect(r.headers['retry-after']).toBe('5');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.payload).not.toContain('ECONNREFUSED');
  } finally {
    for (const n of names) delete own[n];
  }
  expect((await me(w)).statusCode).toBe(200);
});

test('ADR-0607 PD-01 accountKey는 부를 때마다 같고 계정이 다르면 다르며, 계정 ID·판매자 ID를 담지 않는다', async () => {
  const keyOf = async (who: Who) => (JSON.parse((await me(who)).payload) as { accountKey: string }).accountKey;
  // 가린 이메일과 이름이 같은 두 계정
  const a = await signedIn('partner_member', 'same.one@haeoreum.example', '같은 이름');
  const b = await signedIn('partner_member', 'same.two@haeoreum.example', '같은 이름');
  const key = await keyOf(a);
  expect(await keyOf(a)).toBe(key);
  expect(await keyOf(b)).not.toBe(key);
  for (const id of [a.id, PROMOTER]) expect(key).not.toContain(id.slice(0, 8));
});
