// ADR-0602 관제 내 계정(SCR-028 /me)의 보안 경로와 접속기록(FR-028, POL-020, I-T53, ASVS v5.0.0-6.3.3·6.4.4·7.4.3·7.5.1·7.5.2·8.2.2·16.3.1).
// 규칙 하나하나(시도 횟수·장애 때 되돌림 등)는 파트너와 같은 유스케이스라 partner-account-security-http.test.ts가 본다. 여기서는 관제 경로가 그 규칙에 이어졌는지,
// 두 콘솔의 세션과 재인증이 섞이지 않는지, 바꾼 일이 접속기록에 비밀 값 없이 남는지를 본다. 저장소는 메모리다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { JoseAdminReauthVerifier } from '../src/modules/admin/adapters/jose-admin-reauth-verifier.js';
import { JoseAdminTokenSigner } from '../src/modules/admin/adapters/jose-admin-token-signer.js';
import { LocalPepper } from '../src/modules/admin/adapters/local-pepper.js';
import { LocalTotpSeedCipher } from '../src/modules/admin/adapters/local-totp-seed-cipher.js';
import type { MemoryAdminAccountStore } from '../src/modules/admin/adapters/memory-admin-account-store.js';
import { loadPolicyLists } from '../src/modules/admin/adapters/word-list-files.js';
import { GetAdminAuthz } from '../src/modules/admin/application/get-admin-authz.js';
import { LoginPasswordStep } from '../src/modules/admin/application/login-password-step.js';
import { LoginSecondStep } from '../src/modules/admin/application/login-second-step.js';
import { SetAdminPassword } from '../src/modules/admin/application/set-admin-password.js';
import { BeginTotpEnrollment, ConfirmTotpEnrollment } from '../src/modules/admin/application/totp-enrollment.js';
import { DEFAULT_ADMIN_AUTH_CONFIG } from '../src/modules/admin/domain/auth-config.js';
import { ADMIN_LOGIN_STORE } from '../src/modules/admin/domain/ports.js';
import { base32Decode, totpAt } from '../src/modules/admin/domain/totp.js';
import { JoseTokenSigner, TokenKeyRing } from '../src/modules/session/index.js';
import { HmacIdentityHashers } from '../src/modules/verification/index.js';
import { fanKey, ISSUER, recordingSignals, testAgency, testDeviceRefs } from './support.js';

type Aud = 'ops' | 'partner';
type Role = 'viewer' | 'operator' | 'commander' | 'cs_agent' | 'cs_lead' | 'partner_admin';
const PROMOTER = '0190f3a1-7c2e-7a00-8000-000000000602';
const PW = '봄비내리는월요일아침의커피한잔';
const NEW_PW = '늦가을강가를걷던세사람의긴그림자';
const FROM = { 'x-forwarded-for': '203.0.113.44', 'user-agent': 'Chrome/131', 'x-request-id': 'req-0602' };
const clock = fakeClock({ now: Date.parse('2026-12-26T10:00:00+09:00') });

let svc: Awaited<ReturnType<typeof createService>>;
let store: MemoryAdminAccountStore;
let guard: GetAdminAuthz;
let seq = 0;

interface Account {
  id: string;
  aud: Aud;
  email: string;
  seed: Buffer;
  recoveryCodes: string[];
}

const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
const problemOf = (r: { statusCode: number; payload: string }) => ({ status: r.statusCode, type: String(json(r).type ?? '').replace(/^.*\//, '') });
const REAUTH_REQUIRED = { status: 403, type: 'reauth-required' };
const NOT_FOUND = { status: 404, type: 'session-not-found' };

/** 새 30초 칸의 코드(한 칸의 코드는 한 번만 쓸 수 있다) */
function nextCode(seed: Buffer): string {
  clock.advance(30_000);
  return totpAt(seed, Math.floor(clock.now() / 30_000));
}

async function makeAccount(role: Role): Promise<Account> {
  const id = randomUUID();
  const aud: Aud = role === 'partner_admin' ? 'partner' : 'ops';
  const email = `a0602-${++seq}@peaket.example`;
  store.create({ id, role, email, status: 'ACTIVE', promoterId: aud === 'partner' ? PROMOTER : null, displayName: '담당', now: clock.now() });
  await svc.app.get(SetAdminPassword).run({ accountId: id, password: PW, ...(aud === 'partner' ? { partner: { names: [], numbers: [] } } : {}) });
  const { otpauthUri } = await svc.app.get(BeginTotpEnrollment).run({ accountId: id, now: clock.now() });
  const seed = seedOf(otpauthUri);
  const { recoveryCodes } = await svc.app.get(ConfirmTotpEnrollment).run({ accountId: id, code: totpAt(seed, Math.floor(clock.now() / 30_000)) });
  return { id, aud, email, seed, recoveryCodes };
}
const secretOf = (otpauthUri: string): string => {
  const secret = new URL(otpauthUri).searchParams.get('secret');
  if (!secret) throw new Error('otpauth 주소에 secret이 없다');
  return secret;
};
const seedOf = (otpauthUri: string) => base32Decode(secretOf(otpauthUri));

/** 로그인해 세션 ID를 받는다. 2단계의 결과가 DONE이 아니면 그 결과를 던진다 */
async function login(a: Account, deviceId: string, code = nextCode(a.seed)): Promise<string> {
  const first = await svc.app.get(LoginPasswordStep).run({ aud: a.aud, email: a.email, password: PW, ip: '203.0.113.10', deviceId, humanCheckToken: 'ok' });
  if (first.kind !== 'PASSED') throw new Error(first.kind);
  const done = await svc.app.get(LoginSecondStep).run({ aud: a.aud, loginStep: first.loginStep, code, ip: '203.0.113.10', deviceId });
  if (done.kind !== 'DONE') throw new Error(done.kind);
  return done.sessionId;
}

type Method = 'GET' | 'POST' | 'DELETE';
/** 그 계정의 세션으로 부른다. at은 부를 콘솔의 경로다(기본은 자기 콘솔) */
const call = (a: Account, sid: string, method: Method, path: string, o: { token?: string; body?: object; at?: Aud } = {}) =>
  svc.http.inject({
    method,
    url: `/v1/${o.at ?? a.aud}/auth/${path}`,
    headers: { 'x-user-id': a.id, 'x-session-id': sid, 'x-user-aud': a.aud, ...FROM, ...(o.token === undefined ? {} : { 'x-reauth-token': o.token }) },
    ...(o.body ? { payload: o.body } : {}),
  });

async function reauth(a: Account, sid: string, act = 'ACCOUNT_SECURITY'): Promise<string> {
  const r = await call(a, sid, 'POST', 'reauthentications', { body: { act, password: PW, code: nextCode(a.seed) } });
  expect(r.statusCode, r.payload).toBe(200);
  return String(json(r).reauthToken);
}
const isAlive = async (a: Account, sid: string) => (await guard.getAdminAuthz({ adminAccountId: a.id, sessionId: sid })).valid;

/** work를 하는 동안 표준 출력에 나간 법정 접속기록 줄. 재인증·로그인 줄은 뺀다 */
async function accessLinesOf(work: () => Promise<void>): Promise<Record<string, unknown>[]> {
  const lines: Record<string, unknown>[] = [];
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => {
    for (const l of String(chunk).split('\n')) if (l.includes('"kind":"legal-access"')) lines.push(JSON.parse(l) as Record<string, unknown>);
    return true;
  }) as never);
  try {
    await work();
  } finally {
    spy.mockRestore();
  }
  return lines.filter((l) => l.event !== 'REAUTH' && l.event !== 'LOGIN');
}
const shapeOf = (l: Record<string, unknown>) => [l.event, l.act, l.result, l.failure];

beforeAll(async () => {
  const fan = await fanKey();
  const admin = await fanKey();
  const keys = await TokenKeyRing.fromEnv({
    PEAKET_ENV: 'ci',
    PEAKET_FAN_TOKEN_KEY: JSON.stringify(fan.privateJwk),
    PEAKET_ADMIN_TOKEN_KEY: JSON.stringify({ ...admin.privateJwk, kid: 'admin-0602-ops' }),
  });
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
        totpCipher: new LocalTotpSeedCipher(Buffer.alloc(32, 6)),
        signer: new JoseAdminTokenSigner(keys, ISSUER),
        reauthVerifier: new JoseAdminReauthVerifier(keys, ISSUER, clock),
      },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    adminAuthz: { getAdminAuthz: async (q) => (guard ? guard.getAdminAuthz(q) : { valid: false, role: '' }) },
  });
  store = svc.app.get<MemoryAdminAccountStore>(ADMIN_LOGIN_STORE);
  guard = new GetAdminAuthz(store, store, clock);
});

afterAll(async () => {
  await svc?.close();
});

describe('ADR-0602 관제 내 계정의 보안', () => {
  test('I-T53 ⑧ [ASVS v5.0.0-6.4.4] 관제 역할 다섯 모두 자기 보안 요약과 기기 목록을 보고, 비밀번호 바꾸기 필요 세션은 403이다', async () => {
    for (const role of ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'] as const) {
      const a = await makeAccount(role);
      const sid = await login(a, 'dev-1');
      const summary = await call(a, sid, 'GET', 'security-settings');
      expect(summary.statusCode, `${role} ${summary.payload}`).toBe(200);
      expect(summary.headers['cache-control']).toBe('no-store');
      expect(json(summary)).toEqual({ totpRegistered: true, recoveryCodesRemaining: 10, passkeyCount: 0, sessionLimit: 2 });
      const devices = await call(a, sid, 'GET', 'sessions');
      expect(json(devices).items).toEqual([{ sessionId: sid, deviceName: null, lastActiveAt: new Date(clock.now()).toISOString(), current: true, otherSessions: 0 }]);
      const limited = await svc.http.inject({ method: 'GET', url: '/v1/ops/auth/security-settings', headers: { 'x-user-id': a.id, 'x-session-id': sid, 'x-user-aud': 'ops', 'x-user-scope': 'password:change' } });
      expect(problemOf(limited)).toEqual({ status: 403, type: 'password-change-required' });
    }
  });

  test('I-T53 ⑨ [ASVS v5.0.0-6.3.3] 관제에서 인증 앱을 다시 등록하면 확인한 뒤에만 새 앱으로 바뀌고, 옛 앱과 옛 복구 코드는 못 쓰며, 지금 세션은 남는다', async () => {
    const a = await makeAccount('commander');
    const sid = await login(a, 'dev-1');
    const begun = await call(a, sid, 'POST', 'totp-enrollments', { token: await reauth(a, sid) });
    expect(begun.statusCode, begun.payload).toBe(201);
    expect(begun.headers['cache-control']).toBe('no-store');
    const newSeed = seedOf(String(json(begun).otpauthUri));
    expect((await store.getTotp(a.id))?.pendingEnc).not.toBeNull();
    // 확인하기 전에는 옛 앱이 그대로다
    await login(a, 'dev-2');

    const confirmed = await call(a, sid, 'POST', 'totp-confirmations', { body: { code: nextCode(newSeed) } });
    expect(confirmed.statusCode, confirmed.payload).toBe(200);
    expect(confirmed.headers['cache-control']).toBe('no-store');
    const codes = json(confirmed).recoveryCodes as string[];
    expect(new Set(codes).size).toBe(10);
    expect(codes.filter((c) => a.recoveryCodes.includes(c))).toEqual([]);
    expect(await isAlive(a, sid)).toBe(true);
    await expect(login(a, 'dev-3')).rejects.toThrow('CODE_INVALID');
    await expect(login(a, 'dev-3', a.recoveryCodes[0])).rejects.toThrow('CODE_INVALID');
    await login(a, 'dev-3', nextCode(newSeed));
  });

  test('I-T53 ⑩ [ASVS v5.0.0-6.4.4] 관제에서 복구 코드를 다시 만들면 새 10개를 한 번 주고 옛 코드는 못 쓴다', async () => {
    const a = await makeAccount('cs_lead');
    const sid = await login(a, 'dev-1');
    await login(a, 'dev-2', a.recoveryCodes[0]);
    expect(json(await call(a, sid, 'GET', 'security-settings')).recoveryCodesRemaining).toBe(9);
    const made = await call(a, sid, 'POST', 'recovery-codes', { token: await reauth(a, sid) });
    expect(made.statusCode, made.payload).toBe(200);
    expect(made.headers['cache-control']).toBe('no-store');
    const codes = json(made).recoveryCodes as string[];
    expect(new Set(codes).size).toBe(10);
    expect(json(await call(a, sid, 'GET', 'security-settings')).recoveryCodesRemaining).toBe(10);
    await expect(login(a, 'dev-3', a.recoveryCodes[1])).rejects.toThrow('CODE_INVALID');
    await login(a, 'dev-3', codes[0]);
  });

  test('I-T53 ⑪ [ASVS v5.0.0-7.4.3] [ASVS v5.0.0-7.5.2] [ASVS v5.0.0-8.2.2] 관제에서 다른 기기를 끊으면 그 세션만 끝나고, 지금 세션과 남의 세션은 끊지 못한다', async () => {
    const a = await makeAccount('operator');
    const mine = await login(a, 'dev-1');
    const other = await login(a, 'dev-2');
    const b = await makeAccount('operator');
    const theirs = await login(b, 'dev-1');
    const token = await reauth(a, mine);
    expect(problemOf(await call(a, mine, 'DELETE', `sessions/${theirs}`, { token }))).toEqual(NOT_FOUND);
    expect(problemOf(await call(a, mine, 'DELETE', `sessions/${mine}`, { token }))).toEqual(NOT_FOUND);
    expect([await isAlive(b, theirs), await isAlive(a, mine), await isAlive(a, other)]).toEqual([true, true, true]);
    // 404는 토큰을 쓰지 않아 같은 토큰으로 맞는 기기를 끊는다
    expect((await call(a, mine, 'DELETE', `sessions/${other}`, { token })).statusCode).toBe(204);
    expect([await isAlive(a, mine), await isAlive(a, other)]).toEqual([true, false]);
    expect(store.terminatedEvents().filter((e) => e.accountId === a.id)).toEqual([{ accountId: a.id, sessionId: other, reason: 'LOGOUT' }]);
  });

  test('I-T53 ⑫ [ASVS v5.0.0-7.5.1] 재인증이 없거나, 다른 작업·다른 세션·이미 쓴 것이면 관제의 세 작업이 모두 403이고 아무것도 바뀌지 않는다', async () => {
    const a = await makeAccount('commander');
    const mine = await login(a, 'dev-1');
    const other = await login(a, 'dev-2');
    const used = await reauth(a, mine);
    expect((await call(a, mine, 'POST', 'recovery-codes', { token: used })).statusCode).toBe(200);
    const codes = store.recoveryCodes(a.id);
    for (const [why, token] of [
      ['없음', undefined],
      ['다른 작업', await reauth(a, mine, 'APPROVAL')],
      ['다른 세션', await reauth(a, other)],
      ['이미 씀', used],
    ] as const) {
      const o = token === undefined ? {} : { token };
      expect(problemOf(await call(a, mine, 'POST', 'totp-enrollments', o)), why).toEqual(REAUTH_REQUIRED);
      expect(problemOf(await call(a, mine, 'POST', 'recovery-codes', o)), why).toEqual(REAUTH_REQUIRED);
      expect(problemOf(await call(a, mine, 'DELETE', `sessions/${other}`, o)), why).toEqual(REAUTH_REQUIRED);
    }
    expect((await store.getTotp(a.id))?.pendingEnc).toBeNull();
    expect(store.recoveryCodes(a.id)).toEqual(codes);
    expect(await isAlive(a, other)).toBe(true);
  });

  test('I-T53 ⑬ [ASVS v5.0.0-8.2.2] 한 콘솔의 세션과 재인증 토큰으로 다른 콘솔의 경로를 쓰지 못한다(양쪽 모두)', async () => {
    const ops = await makeAccount('commander');
    const partner = await makeAccount('partner_admin');
    const opsSid = await login(ops, 'dev-1');
    const partnerSid = await login(partner, 'dev-1');
    for (const [a, sid, target, targetSid] of [
      [ops, opsSid, partner, partnerSid],
      [partner, partnerSid, ops, opsSid],
    ] as const) {
      const at = target.aud;
      const token = await reauth(a, sid);
      for (const [method, path] of [
        ['GET', 'security-settings'],
        ['GET', 'sessions'],
        ['POST', 'totp-enrollments'],
        ['POST', 'recovery-codes'],
        ['DELETE', `sessions/${targetSid}`],
      ] as const) {
        expect((await call(a, sid, method, path, { at, token })).statusCode, `${a.aud} 세션으로 ${at} ${path}`).toBe(401);
      }
      expect((await call(a, sid, 'POST', 'totp-confirmations', { at, body: { code: '123456' } })).statusCode).toBe(401);
      // 세션은 맞지만 재인증 토큰이 다른 콘솔에서 받은 것이다
      expect(problemOf(await call(target, targetSid, 'POST', 'totp-enrollments', { token }))).toEqual(REAUTH_REQUIRED);
      expect(problemOf(await call(target, targetSid, 'POST', 'recovery-codes', { token }))).toEqual(REAUTH_REQUIRED);
    }
    expect([await isAlive(ops, opsSid), await isAlive(partner, partnerSid)]).toEqual([true, true]);
  });

  test('16.3.1 ② [ASVS v5.0.0-16.3.1] 두 콘솔 모두 비밀번호·인증 앱·복구 코드 바꾸기와 기기 끊기의 성공과 거절을 접속기록에 남기고, 비밀 값과 끊은 세션 ID는 싣지 않는다', async () => {
    for (const role of ['commander', 'partner_admin'] as const) {
      const a = await makeAccount(role);
      const mine = await login(a, 'dev-1');
      const other = await login(a, 'dev-2');
      const secrets: string[] = [PW, NEW_PW, other];
      const lines = await accessLinesOf(async () => {
        await call(a, mine, 'POST', 'totp-enrollments');
        const token = await reauth(a, mine);
        const uri = String(json(await call(a, mine, 'POST', 'totp-enrollments', { token })).otpauthUri);
        const seed = seedOf(uri);
        const wrong = totpAt(seed, Math.floor(clock.now() / 30_000)) === '000001' ? '000002' : '000001';
        await call(a, mine, 'POST', 'totp-confirmations', { body: { code: wrong } });
        const code = nextCode(seed);
        const first = json(await call(a, mine, 'POST', 'totp-confirmations', { body: { code } })).recoveryCodes as string[];
        a.seed = seed;
        await call(a, mine, 'POST', 'totp-confirmations', { body: { code } });
        await call(a, mine, 'POST', 'recovery-codes', { token });
        const token2 = await reauth(a, mine);
        const second = json(await call(a, mine, 'POST', 'recovery-codes', { token: token2 })).recoveryCodes as string[];
        const token3 = await reauth(a, mine);
        await call(a, mine, 'DELETE', `sessions/${randomUUID()}`, { token: token3 });
        await call(a, mine, 'DELETE', `sessions/${other}`, { token: token3 });
        await call(a, mine, 'POST', 'password-changes', { body: { currentPassword: `${PW}가`, newPassword: NEW_PW } });
        await call(a, mine, 'POST', 'password-changes', { body: { currentPassword: PW, newPassword: PW } });
        await call(a, mine, 'POST', 'password-changes', { body: { currentPassword: PW, newPassword: NEW_PW } });
        secrets.push(secretOf(uri), wrong, code, token, token2, token3, ...first, ...second);
      });
      expect(lines.map(shapeOf)).toEqual([
        ['TOTP', 'REGISTER', 'FAILED', 'session'],
        ['TOTP', 'REGISTER', 'FAILED', 'totp'],
        ['TOTP', 'REGISTER', 'SUCCESS', undefined],
        ['TOTP', 'REGISTER', 'FAILED', 'session'],
        ['RECOVERY_CODES', undefined, 'FAILED', 'session'],
        ['RECOVERY_CODES', undefined, 'SUCCESS', undefined],
        ['SESSION_END', undefined, 'FAILED', 'conflict'],
        ['SESSION_END', undefined, 'SUCCESS', undefined],
        ['PASSWORD_CHANGE', undefined, 'FAILED', 'password'],
        ['PASSWORD_CHANGE', undefined, 'FAILED', 'policy'],
        ['PASSWORD_CHANGE', undefined, 'SUCCESS', undefined],
      ]);
      for (const l of lines) expect(l).toMatchObject({ account_id: a.id, client_ip: '203.0.113.44', user_agent: 'Chrome/131', request_id: 'req-0602', is_admin: 1 });
      // 비밀번호·시드·코드·토큰의 원문은 어느 줄에도 없다(6자리 코드는 시각의 숫자와 겹칠 수 있어 칸 값으로 본다)
      const values = lines.flatMap((l) => Object.values(l).map(String));
      for (const s of secrets) expect(values.filter((v) => (s.length === 6 ? v === s : v.includes(s)))).toEqual([]);
    }
  });

  test('16.3.1 ③ [ASVS v5.0.0-16.3.1] 저장소가 답하지 않아 복구 코드를 만들지 못하면 503이고 접속기록에 unavailable로 남는다', async () => {
    const a = await makeAccount('operator');
    const sid = await login(a, 'dev-1');
    const token = await reauth(a, sid);
    const down = vi.spyOn(store, 'replaceRecoveryCodes').mockRejectedValueOnce(new Error('db down'));
    try {
      const lines = await accessLinesOf(async () => {
        expect(problemOf(await call(a, sid, 'POST', 'recovery-codes', { token }))).toEqual({ status: 503, type: 'admin-login-unavailable' });
      });
      expect(lines.map(shapeOf)).toEqual([['RECOVERY_CODES', undefined, 'FAILED', 'unavailable']]);
    } finally {
      down.mockRestore();
    }
  });
});
