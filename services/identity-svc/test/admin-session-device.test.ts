// F-09-6-t2 S3(RV-11a): 관리 계정 상세의 세션 browser·os는 그 세션을 열 때 남긴 화면용 기기 이름을 나눈 값이다(계획 docs/review/plans/F-09-6-t2.md §3.3·§5·§6 S3).
// 정본: docs/features/identity.md §6 '상세의 세션 기기 칸·지정 시각·멱등 키 범위' ①(기기 이름 '브라우저 · 운영체제'를 나눈다. 없으면 둘 다 빈 글자,
// 한 낱말이면 브라우저 이름표에 있으면 browser, 운영체제 이름표에 있으면 os에만. IP 주소와 User-Agent 원문은 싣지 않는다),
// docs/data.md admin_session.device_label, openapi AdminAccountDetail.sessions(브라우저·운영체제·시각, IP 없음), ADR-0209.
// ㉑-1~3은 session 모듈이 내보내는 splitDeviceLabel(계획 §5 공개 인터페이스), ㉑-4는 실제 관리 로그인 2단계(HTTP)로 연 세션을
// 실제 gRPC AdminAccountService.GetAdminAccount로 왕복해 본다(메모리 저장소, admin-login-http·admin-account-http 시험과 같은 조립).
import 'reflect-metadata';
import * as grpc from '@grpc/grpc-js';
import { type AdminAuthzPort, createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { startGrpcServer } from '../src/grpc-server.js';
import { JoseAdminTokenSigner } from '../src/modules/admin/adapters/jose-admin-token-signer.js';
import { LocalPepper } from '../src/modules/admin/adapters/local-pepper.js';
import { LocalTotpSeedCipher } from '../src/modules/admin/adapters/local-totp-seed-cipher.js';
import type { MemoryAdminAccountStore } from '../src/modules/admin/adapters/memory-admin-account-store.js';
import { MemoryAdminMailer } from '../src/modules/admin/adapters/memory-admin-mailer.js';
import { Pbkdf2AdminPasswords } from '../src/modules/admin/adapters/pbkdf2-admin-passwords.js';
import { loadPolicyLists } from '../src/modules/admin/adapters/word-list-files.js';
import { GetAdminAuthz } from '../src/modules/admin/application/get-admin-authz.js';
import { ManageAdminAccounts } from '../src/modules/admin/application/manage-admin-accounts.js';
import { BeginTotpEnrollment, ConfirmTotpEnrollment } from '../src/modules/admin/application/totp-enrollment.js';
import { DEFAULT_ADMIN_AUTH_CONFIG } from '../src/modules/admin/domain/auth-config.js';
import { ADMIN_LOGIN_STORE } from '../src/modules/admin/domain/ports.js';
import { base32Decode, totpAt } from '../src/modules/admin/domain/totp.js';
import { adminAccountHandlers } from '../src/modules/admin/inbound/admin-account.grpc.js';
import { identityPackage } from '../src/modules/session/inbound/session.grpc.js';
import { deviceLabelOf, JoseTokenSigner, splitDeviceLabel, TokenKeyRing } from '../src/modules/session/index.js';
import { HmacIdentityHashers } from '../src/modules/verification/index.js';
import { fanKey, ISSUER, recordingSignals, testAgency, testDeviceRefs } from './support.js';

describe('BOT-152 ㉑ 기기 이름 나누기(RV-11a, F-09-6-t2 S3)', () => {
  test("BOT-152 ㉑-1 기기 이름 'Chrome · Windows'는 browser Chrome·os Windows다", () => {
    expect(splitDeviceLabel('Chrome · Windows')).toEqual({ browser: 'Chrome', os: 'Windows' });
    // 여러 낱말 이름·앱 안 브라우저도 가운뎃점 앞뒤로 나눈다
    expect(splitDeviceLabel('Samsung Internet · Android')).toEqual({ browser: 'Samsung Internet', os: 'Android' });
    expect(splitDeviceLabel('카카오톡 · iPhone')).toEqual({ browser: '카카오톡', os: 'iPhone' });
    expect(splitDeviceLabel('Edge · ChromeOS')).toEqual({ browser: 'Edge', os: 'ChromeOS' });
    // 로그인 때 기기 이름을 만드는 함수의 결과를 그대로 나눈다(같은 목록)
    const chromeOnWindows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    const safariOnMac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
    expect(splitDeviceLabel(deviceLabelOf(chromeOnWindows))).toEqual({ browser: 'Chrome', os: 'Windows' });
    expect(splitDeviceLabel(deviceLabelOf(safariOnMac))).toEqual({ browser: 'Safari', os: 'macOS' });
  });

  test('BOT-152 ㉑-2 기기 이름이 없으면 둘 다 빈 글자다', () => {
    for (const none of [null, undefined, '']) expect(splitDeviceLabel(none), JSON.stringify(none)).toEqual({ browser: '', os: '' });
    // 기기 이름을 만들지 못한 로그인(알 수 없는 User-Agent)도 같다
    expect(splitDeviceLabel(deviceLabelOf('curl/8.5.0'))).toEqual({ browser: '', os: '' });
  });

  test("BOT-152 ㉑-3 한 낱말 'Firefox'는 browser만, 'macOS'는 os만 채운다", () => {
    expect(splitDeviceLabel('Firefox')).toEqual({ browser: 'Firefox', os: '' });
    expect(splitDeviceLabel('macOS')).toEqual({ browser: '', os: 'macOS' });
    // 운영체제 이름표의 다른 값, 앱 안 브라우저 이름표
    expect(splitDeviceLabel('iPad')).toEqual({ browser: '', os: 'iPad' });
    expect(splitDeviceLabel('ChromeOS')).toEqual({ browser: '', os: 'ChromeOS' });
    expect(splitDeviceLabel('Linux')).toEqual({ browser: '', os: 'Linux' });
    expect(splitDeviceLabel('네이버 앱')).toEqual({ browser: '네이버 앱', os: '' });
    expect(splitDeviceLabel('Samsung Internet')).toEqual({ browser: 'Samsung Internet', os: '' });
    // 둘 다 아닌 낱말은 browser
    expect(splitDeviceLabel('Lynx')).toEqual({ browser: 'Lynx', os: '' });
    // 로그인 때 운영체제만 알아낸 기기 이름도 os에만 들어간다
    expect(splitDeviceLabel(deviceLabelOf('Mozilla/5.0 (X11; Linux x86_64)'))).toEqual({ browser: '', os: 'Linux' });
  });
});

const OPS = '0190f3a1-7c2e-7a00-8000-00000000d521';
const PW = '겨울바다를건너는느린배한척';
const CLIENT_IP = '203.0.113.77';
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const clock = fakeClock({ now: Date.parse('2026-12-08T01:00:00Z') });
const pepper = new LocalPepper(new Map([[1, Buffer.alloc(32, 8)]]), 1);
const authzHolder: { port?: AdminAuthzPort } = {};
let svc: Awaited<ReturnType<typeof createService>>;
let server: Awaited<ReturnType<typeof startGrpcServer>>;
// biome-ignore lint: 시험용 동적 클라이언트
let client: any;
let seed: Buffer;

beforeAll(async () => {
  const fan = await fanKey();
  const admin = await fanKey();
  const keys = await TokenKeyRing.fromEnv({ PEAKET_ENV: 'ci', PEAKET_FAN_TOKEN_KEY: JSON.stringify(fan.privateJwk), PEAKET_ADMIN_TOKEN_KEY: JSON.stringify({ ...admin.privateJwk, kid: 'admin-device' }) });
  svc = await createService({
    name: 'identity-svc',
    module: AppModule.register({
      memory: true,
      session: { signer: new JoseTokenSigner(keys, ISSUER), keys, deviceRefs: testDeviceRefs(), signals: recordingSignals() },
      verification: { provider: testAgency(clock), hashers: HmacIdentityHashers.single(Buffer.alloc(32, 4), Buffer.alloc(32, 5)) },
      admin: {
        config: DEFAULT_ADMIN_AUTH_CONFIG,
        lists: loadPolicyLists({}),
        pepper,
        iterations: 1_000,
        breaches: { isBreached: async () => false },
        humanCheck: { verify: async () => 'OK' },
        signals: { failure: () => {}, alert: () => {} },
        totpCipher: new LocalTotpSeedCipher(Buffer.alloc(32, 6)),
        signer: new JoseAdminTokenSigner(keys, ISSUER),
        cookieDomain: 'peaket.example',
        mailer: new MemoryAdminMailer(),
      },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    adminAuthz: { getAdminAuthz: (q, o) => authzHolder.port!.getAdminAuthz(q, o) },
  });
  authzHolder.port = svc.app.get(GetAdminAuthz);
  const store = svc.app.get<MemoryAdminAccountStore>(ADMIN_LOGIN_STORE);
  store.create({ id: OPS, role: 'operator', email: 'device.check@peaket.example', status: 'ACTIVE', now: clock.now() });
  await store.setPassword({ id: OPS, phc: await new Pbkdf2AdminPasswords(pepper, { iterations: 1_000 }).hash(OPS, PW), breachCheckedAt: clock.now(), now: clock.now() });
  const { otpauthUri } = await svc.app.get(BeginTotpEnrollment).run({ accountId: OPS });
  seed = base32Decode(new URL(otpauthUri).searchParams.get('secret')!);
  await svc.app.get(ConfirmTotpEnrollment).run({ accountId: OPS, code: totpAt(seed, Math.floor(clock.now() / 30_000)) });
  clock.advance(30_000);
  server = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    services: [{ definition: identityPackage().AdminAccountService.service, handlers: adminAccountHandlers({ manage: svc.app.get(ManageAdminAccounts) }, () => {}) }],
  });
  client = new (identityPackage().AdminAccountService)(`127.0.0.1:${server.port}`, grpc.credentials.createInsecure());
});

afterAll(async () => {
  client?.close();
  await server?.close();
  await svc?.close();
});

const post = (body: object, userAgent: string) =>
  svc.http.inject({ method: 'POST', url: '/v1/ops/auth/sessions', headers: { 'content-type': 'application/json', 'x-forwarded-for': CLIENT_IP, 'user-agent': userAgent }, payload: JSON.stringify(body) });

/** 관리 로그인 두 단계(비밀번호 → TOTP)로 세션 하나를 연다. 같은 30초 칸의 코드를 다시 쓰지 않게 칸을 넘긴다 */
async function login(userAgent: string): Promise<void> {
  const first = await post({ email: 'device.check@peaket.example', password: PW }, userAgent);
  expect(first.statusCode, first.payload).toBe(200);
  const { loginStep } = JSON.parse(first.payload) as { loginStep: string };
  const second = await post({ loginStep, code: totpAt(seed, Math.floor(clock.now() / 30_000)) }, userAgent);
  expect(second.statusCode, second.payload).toBe(200);
  expect(JSON.parse(second.payload)).toEqual({ next: 'DONE' });
  clock.advance(30_000);
}

const getAccount = (id: string) =>
  new Promise<{ err: grpc.ServiceError | null; res: Record<string, unknown> }>((resolve) => client.GetAdminAccount({ admin_account_id: id }, (err: grpc.ServiceError | null, res: Record<string, unknown>) => resolve({ err, res })));

describe('BOT-152 ㉑ 계정 상세의 세션 기기 칸(RV-11a, F-09-6-t2 S3)', () => {
  test('BOT-152 ㉑-4 gRPC 상세 세션이 로그인 때의 기기 칸을 싣고 IP·User-Agent 원문은 없다', async () => {
    await login(CHROME_UA);
    await login('curl/8.5.0');
    const got = await getAccount(OPS);
    expect(got.err).toBeNull();
    const sessions = (got.res.sessions as Record<string, unknown>[]).slice().sort((a, b) => Number(a.created_at_ms) - Number(b.created_at_ms));
    expect(sessions).toHaveLength(2);
    // 칸은 proto AdminSessionSummary 그대로(세션 ID·브라우저·운영체제·시각)이고 IP·User-Agent 칸이 없다
    for (const s of sessions) expect(Object.keys(s).sort()).toEqual(['browser', 'created_at_ms', 'last_active_at_ms', 'os', 'session_id']);
    expect(sessions[0]).toMatchObject({ browser: 'Chrome', os: 'Windows' });
    expect(sessions[1]).toMatchObject({ browser: '', os: '' });
    const wire = JSON.stringify(got.res);
    for (const raw of [CLIENT_IP, 'Mozilla', '131.0.0.0', 'Win64', 'curl']) expect(wire, raw).not.toContain(raw);
  });
});
