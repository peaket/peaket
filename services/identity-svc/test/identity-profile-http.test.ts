// 계정 설정의 프로필·선택 동의 REST 경로(openapi GET /v1/identity/profile, PUT·DELETE /v1/identity/consents/{kind},
// docs/features/identity.md §8, SCR-017 ①·④·⑦, FR-017, POL-019·023). 메모리 조립(AppModule memory)과 http.inject로 본다.
// 본인확인 여부는 실제 본인확인 확정 경로(StartVerification·ConfirmVerification)로 채운다: 계정 클레임(ACCOUNT_CLAIMS)까지 진짜 코드를 지난다.
import 'reflect-metadata';
import { Writable } from 'node:stream';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { MemorySessionStore } from '../src/modules/session/adapters/memory-session-store.js';
import { ConsentError } from '../src/modules/session/application/consent-error.js';
import { DeleteIdentityConsent } from '../src/modules/session/application/delete-identity-consent.js';
import { PutIdentityConsent } from '../src/modules/session/application/put-identity-consent.js';
import { SESSION_STORE } from '../src/modules/session/domain/ports.js';
import { CreateSession, EndSession, JoseTokenSigner, TokenKeyRing } from '../src/modules/session/index.js';
import { ConfirmVerification } from '../src/modules/verification/application/confirm-verification.js';
import { StartVerification } from '../src/modules/verification/application/start-verification.js';
import { HmacIdentityHashers } from '../src/modules/verification/index.js';
import { agencyResult, fanKey, ISSUER, newKey, recordingSignals, testAgency, testDeviceRefs } from './support.js';

const PROFILE = '/v1/identity/profile';
const CONSENTS = '/v1/identity/consents';
/** 고지 문안의 판(docs/features/identity.md §8 가입 마무리: 약관·개인정보 처리방침 시행일) */
const NOTICE = '2026-11-01';
/** 처리방침의 시행일(개인정보 고지 둘) */
const PRIVACY_NOTICE = '2026-12-25';
/** 광고성 정보 수신 동의 문구를 바꾼 날(정보통신망법 §50①, 2026-12-24) */
const MARKETING_NOTICE = '2026-12-24';
let svc: Awaited<ReturnType<typeof createService>>;
let store: MemorySessionStore;
const clock = fakeClock({ now: Date.parse('2026-11-03T03:00:00.000Z') });

beforeAll(async () => {
  const fan = await fanKey();
  const keys = await TokenKeyRing.fromEnv({ PEAKET_ENV: 'ci', PEAKET_FAN_TOKEN_KEY: JSON.stringify(fan.privateJwk) });
  svc = await createService({
    name: 'identity-svc',
    module: AppModule.register({
      memory: true,
      session: { signer: new JoseTokenSigner(keys, ISSUER), keys, deviceRefs: testDeviceRefs(), signals: recordingSignals(), cookieDomain: 'peaket.example' },
      verification: { provider: testAgency(clock), hashers: HmacIdentityHashers.single(Buffer.alloc(32, 4), Buffer.alloc(32, 5)) },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: new Writable({ write: (_c, _e, cb) => cb() }),
  });
  store = svc.app.get<MemorySessionStore>(SESSION_STORE);
});
afterAll(async () => {
  await svc?.close();
});

type Fan = { accountId: string; sessionId: string };
let seq = 0;
const login = (email: string | null = null) => svc.app.get(CreateSession).run({ idempotencyKey: newKey(), provider: 'kakao', providerUserId: `profile-${seq++}`, email, emailVerified: false, deviceId: 'dev-profile' });
const fan = (s: Fan) => ({ 'x-user-id': s.accountId, 'x-session-id': s.sessionId, 'x-user-aud': 'fan', 'x-user-scope': '', 'content-type': 'application/json' });
const getProfile = (s: Fan) => svc.http.inject({ method: 'GET', url: PROFILE, headers: fan(s) });
const putConsent = (s: Fan, kind: string) => svc.http.inject({ method: 'PUT', url: `${CONSENTS}/${kind}`, headers: fan(s) });
// 철회는 본문이 없다: application/json 머리를 붙이지 않는다(빈 JSON 본문으로 400이 나지 않게)
const deleteConsent = (s: Fan, kind: string) =>
  svc.http.inject({ method: 'DELETE', url: `${CONSENTS}/${kind}`, headers: { 'x-user-id': s.accountId, 'x-session-id': s.sessionId, 'x-user-aud': 'fan', 'x-user-scope': '' } });
const signup = (s: Fan, body: Record<string, unknown>) => svc.http.inject({ method: 'POST', url: '/v1/identity/signup-completions', headers: fan(s), payload: JSON.stringify({ ageOver14: true, ...body }) });
const iso = (ms: number) => new Date(ms).toISOString();

describe('GET /v1/identity/profile(getIdentityProfile)', () => {
  test('SCR017①⑥_프로필은_200이고_휴대폰은_가리고_이메일·원문번호를_싣지_않으며_no-store다 [ASVS v5.0.0-14.3.2]', async () => {
    const s = await login('fan-a@example.com');
    const at = clock.now();
    expect((await signup(s, { consents: { terms: true, privacy: true, marketing: false, phone: true }, nickname: '프로필팬', phone: '01012345678' })).statusCode).toBe(200);
    // 저장된 예매자 정보는 고치는 경로가 이번 범위 밖이라 계정 행을 직접 채운다(원문으로 답해야 한다)
    store.setSavedBooker(s.accountId, { name: '김민지', phone: '01099998888' });

    const r = await getProfile(s);
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(r.body)).toEqual({
      nickname: '프로필팬',
      // 회원 코드는 계정마다 난수다(Crockford base32 7자, ADR-0235 결정 4)
      memberCode: expect.stringMatching(/^[0-9A-HJKMNP-TV-Z]{3}-[0-9A-HJKMNP-TV-Z]{4}$/),
      verified: false,
      verifiedAt: null,
      phoneMasked: '010-****-5678',
      savedBookerName: '김민지',
      savedBookerPhone: '01099998888',
      consents: [
        { kind: 'TERMS', noticeVersion: NOTICE, channels: null, agreedAt: iso(at) },
        { kind: 'PRIVACY_REQUIRED', noticeVersion: PRIVACY_NOTICE, channels: null, agreedAt: iso(at) },
        { kind: 'PRIVACY_PHONE', noticeVersion: PRIVACY_NOTICE, channels: null, agreedAt: iso(at) },
      ],
    });
    // 이메일·연락처 원문은 어느 칸에도 없다(가린 값만)
    const body = JSON.parse(r.body) as Record<string, unknown>;
    expect(body).not.toHaveProperty('email');
    expect(body).not.toHaveProperty('phone');
    expect(r.body).not.toContain('fan-a@example.com');
    expect(r.body).not.toContain('01012345678');
  });

  test('SCR017②_본인확인을_마치면_verified와_인증일시가_실리고_저장된_예매자_정보가_없으면_null이다', async () => {
    const s = await login();
    expect((await signup(s, { consents: { terms: true, privacy: true, marketing: false, phone: false }, nickname: '인증팬' })).statusCode).toBe(200);
    const before = await getProfile(s);
    expect(JSON.parse(before.body)).toMatchObject({ verified: false, verifiedAt: null, savedBookerName: null, savedBookerPhone: null, phoneMasked: null });

    // 가입과 본인확인 사이에 시간이 흐른다: 인증 일시가 가입·세션 시각이 아니라 확정 시각인지 가른다
    clock.advance(5 * 60_000);
    const started = await svc.app.get(StartVerification).run({ accountId: s.accountId, sessionId: s.sessionId, purpose: 'FIRST', next: '/' });
    await svc.app.get(ConfirmVerification).run({ accountId: s.accountId, verificationId: started.verificationId, providerResult: agencyResult(clock, started.verificationId, { person: 'profile-verified' }) });

    const after = await getProfile(s);
    expect(after.statusCode).toBe(200);
    expect(JSON.parse(after.body)).toMatchObject({ verified: true, verifiedAt: iso(clock.now()) });
  });
});

describe('PUT /v1/identity/consents/{kind}(putIdentityConsent)', () => {
  test('SCR017③_선택동의_둘을_저장하고_같은_판을_다시_보내면_같은_일시로_200이며_다른_계정과_섞이지_않는다', async () => {
    const a = await login();
    const b = await login();
    const firstAt = clock.now();
    const marketing = { kind: 'MARKETING', noticeVersion: MARKETING_NOTICE, channels: 'EMAIL,PUSH', agreedAt: iso(firstAt) };

    const first = await putConsent(a, 'MARKETING');
    expect(first.statusCode).toBe(200);
    expect(first.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(first.body)).toEqual(marketing);
    expect(store.consentsOf(a.accountId)).toEqual([{ kind: 'MARKETING', noticeVersion: MARKETING_NOTICE, channels: 'EMAIL,PUSH' }]);

    // 같은 판을 다시 보내면 행을 더하지 않고 처음 동의 일시를 그대로 준다(멱등). 시계를 밀어 새 시각과 견준다
    clock.advance(60_000);
    const again = await putConsent(a, 'MARKETING');
    expect(again.statusCode).toBe(200);
    expect(JSON.parse(again.body)).toEqual(marketing);
    expect(store.consentsOf(a.accountId)).toEqual([{ kind: 'MARKETING', noticeVersion: MARKETING_NOTICE, channels: 'EMAIL,PUSH' }]);

    // 휴대폰 번호 수집 동의는 수신 채널이 없다. 두 동의가 한 계정에 쌓인다
    const phone = await putConsent(a, 'PRIVACY_PHONE');
    expect(phone.statusCode).toBe(200);
    expect(JSON.parse(phone.body)).toEqual({ kind: 'PRIVACY_PHONE', noticeVersion: PRIVACY_NOTICE, channels: null, agreedAt: iso(clock.now()) });
    expect(store.consentsOf(a.accountId).map((c) => c.kind)).toEqual(['MARKETING', 'PRIVACY_PHONE']);

    const profile = await getProfile(a);
    expect(JSON.parse(profile.body).consents).toEqual([
      { kind: 'PRIVACY_PHONE', noticeVersion: PRIVACY_NOTICE, channels: null, agreedAt: iso(clock.now()) },
      marketing,
    ]);
    // 다른 계정에는 아무 동의도 생기지 않는다
    expect(JSON.parse((await getProfile(b)).body).consents).toEqual([]);
  });

  test('SCR017③_새_판에_다시_동의하면_행을_더하고_프로필은_마지막_판만_보여_준다', async () => {
    const s = await login();
    // 지난 판의 동의가 남아 있는 상태를 만든다(새 판에 다시 동의하면 행을 더한다, docs/data.md consent.notice_version)
    const oldAt = clock.now() - 86_400_000;
    expect(await store.transaction((tx) => tx.saveConsent({ accountId: s.accountId, kind: 'MARKETING', noticeVersion: '2026-10-01', channels: 'EMAIL', now: oldAt }))).toEqual({ agreedAt: oldAt });
    expect((await putConsent(s, 'MARKETING')).statusCode).toBe(200);

    const rows = store.consentsOf(s.accountId).filter((c) => c.kind === 'MARKETING');
    expect(rows.map((c) => c.noticeVersion).sort()).toEqual(['2026-10-01', MARKETING_NOTICE]);
    const consents = JSON.parse((await getProfile(s)).body).consents as { kind: string; noticeVersion: string }[];
    expect(consents).toEqual([{ kind: 'MARKETING', noticeVersion: MARKETING_NOTICE, channels: 'EMAIL,PUSH', agreedAt: iso(clock.now()) }]);
  });

  test('SCR017④_선택_동의가_아닌_종류는_400이고_유스케이스도_같은_규칙을_지킨다', async () => {
    const s = await login();
    for (const kind of ['TERMS', 'PRIVACY_REQUIRED', 'UNKNOWN']) expect((await putConsent(s, kind)).statusCode).toBe(400);
    expect(store.consentsOf(s.accountId)).toEqual([]);
    await expect(svc.app.get(PutIdentityConsent).run({ accountId: s.accountId, sessionId: s.sessionId, kind: 'PRIVACY_REQUIRED' })).rejects.toThrow(ConsentError);
  });

  test('SCR017⑤_세션이_없거나_끝났으면_프로필과_동의_쓰기_모두_401이다 [ASVS v5.0.0-7.4.1]', async () => {
    expect((await svc.http.inject({ method: 'GET', url: PROFILE })).statusCode).toBe(401);
    // 신원 판정이 요청 검사보다 먼저다: 모르는 종류도 세션이 없으면 400이 아니라 401이다
    expect((await svc.http.inject({ method: 'PUT', url: `${CONSENTS}/TERMS` })).statusCode).toBe(401);

    const s = await login();
    await svc.app.get(EndSession).run({ sessionId: s.sessionId, accountId: s.accountId });
    const g = await getProfile(s);
    expect(g.statusCode).toBe(401);
    expect(g.headers['www-authenticate']).toBeTruthy();
    const p = await putConsent(s, 'MARKETING');
    expect(p.statusCode).toBe(401);
    expect(p.headers['www-authenticate']).toBeTruthy();
  });
});

describe('DELETE /v1/identity/consents/{kind}(deleteIdentityConsent)', () => {
  test('SCR017_철회①⑧_204이고_그_계정·종류의_모든_판_행을_지우며_no-store다', async () => {
    const s = await login();
    expect((await putConsent(s, 'MARKETING')).statusCode).toBe(200);
    // 지난 판의 행도 함께 지우는지 본다("그 종류의 행을 지운다", docs/data.md consent)
    const oldAt = clock.now() - 86_400_000;
    expect(await store.transaction((tx) => tx.saveConsent({ accountId: s.accountId, kind: 'MARKETING', noticeVersion: '2026-10-01', channels: 'EMAIL', now: oldAt }))).toEqual({ agreedAt: oldAt });
    expect(store.consentsOf(s.accountId).filter((c) => c.kind === 'MARKETING')).toHaveLength(2);

    const r = await deleteConsent(s, 'MARKETING');
    expect(r.statusCode).toBe(204);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(store.consentsOf(s.accountId)).toEqual([]);
    expect(JSON.parse((await getProfile(s)).body).consents).toEqual([]);
  });

  test('SCR017_철회②_동의가_없어도_204다(멱등)', async () => {
    const s = await login();
    expect((await deleteConsent(s, 'MARKETING')).statusCode).toBe(204);
    expect((await deleteConsent(s, 'MARKETING')).statusCode).toBe(204);
    expect((await deleteConsent(s, 'PRIVACY_PHONE')).statusCode).toBe(204);
    expect(store.consentsOf(s.accountId)).toEqual([]);
  });

  test('SCR017_철회③_휴대폰_번호_수집을_철회하면_계정의_휴대폰_번호도_비우고_저장된_예매자_정보는_그대로다', async () => {
    const s = await login();
    expect((await signup(s, { consents: { terms: true, privacy: true, marketing: false, phone: true }, nickname: '번호철회팬', phone: '01012345678' })).statusCode).toBe(200);
    store.setSavedBooker(s.accountId, { name: '김민지', phone: '01099998888' });
    expect(JSON.parse((await getProfile(s)).body)).toMatchObject({ phoneMasked: '010-****-5678', savedBookerName: '김민지', savedBookerPhone: '01099998888' });

    const r = await deleteConsent(s, 'PRIVACY_PHONE');
    expect(r.statusCode).toBe(204);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(store.accountOf(s.accountId)?.phone).toBeNull();
    expect(JSON.parse((await getProfile(s)).body)).toMatchObject({
      phoneMasked: null,
      savedBookerName: '김민지',
      savedBookerPhone: '01099998888',
      consents: [
        { kind: 'TERMS', noticeVersion: NOTICE, channels: null },
        { kind: 'PRIVACY_REQUIRED', noticeVersion: PRIVACY_NOTICE, channels: null },
      ],
    });
  });

  test('SCR017_철회④_마케팅을_철회해도_휴대폰_번호는_그대로다', async () => {
    const s = await login();
    expect((await signup(s, { consents: { terms: true, privacy: true, marketing: true, phone: true }, nickname: '마케팅철회팬', phone: '01012345678' })).statusCode).toBe(200);

    expect((await deleteConsent(s, 'MARKETING')).statusCode).toBe(204);
    expect(store.accountOf(s.accountId)?.phone).toBe('01012345678');
    expect(store.consentsOf(s.accountId).map((c) => c.kind)).toEqual(['TERMS', 'PRIVACY_REQUIRED', 'PRIVACY_PHONE']);
    expect(JSON.parse((await getProfile(s)).body)).toMatchObject({ phoneMasked: '010-****-5678' });
  });

  test('SCR017_철회⑤_다른_계정의_동의와_휴대폰_번호는_건드리지_않는다', async () => {
    const a = await login();
    const b = await login();
    expect((await signup(a, { consents: { terms: true, privacy: true, marketing: true, phone: true }, nickname: '에이팬', phone: '01011112222' })).statusCode).toBe(200);
    expect((await signup(b, { consents: { terms: true, privacy: true, marketing: true, phone: true }, nickname: '비팬', phone: '01033334444' })).statusCode).toBe(200);

    expect((await deleteConsent(a, 'PRIVACY_PHONE')).statusCode).toBe(204);
    expect(store.accountOf(a.accountId)?.phone).toBeNull();
    expect(store.accountOf(b.accountId)?.phone).toBe('01033334444');
    expect(store.consentsOf(b.accountId).map((c) => c.kind)).toEqual(['TERMS', 'PRIVACY_REQUIRED', 'PRIVACY_PHONE', 'MARKETING']);

    expect((await deleteConsent(b, 'MARKETING')).statusCode).toBe(204);
    // 에이의 남은 동의는 비의 철회에 영향받지 않는다
    expect(store.consentsOf(a.accountId).map((c) => c.kind)).toEqual(['TERMS', 'PRIVACY_REQUIRED', 'MARKETING']);
  });

  // 개인정보 보호법 §38④: 동의한 곳보다 어렵지 않게 철회한다(ADR-0550)
  test('SCR017_철회⑨_연계정보_이용_동의도_철회하고_그_종류만_지운다', async () => {
    const s = await login();
    expect((await putConsent(s, 'CI_LINKAGE')).statusCode).toBe(200);
    expect((await putConsent(s, 'MARKETING')).statusCode).toBe(200);
    expect((await deleteConsent(s, 'CI_LINKAGE')).statusCode).toBe(204);
    expect(store.consentsOf(s.accountId).map((c) => c.kind)).toEqual(['MARKETING']);
    expect((await deleteConsent(s, 'CI_LINKAGE')).statusCode).toBe(204);
  });

  test('SCR017_철회⑥_세션이_없거나_끝났으면_401이다 [ASVS v5.0.0-7.4.1]', async () => {
    // 신원 판정이 요청 검사보다 먼저다: 모르는 종류도 세션이 없으면 400이 아니라 401이다
    expect((await svc.http.inject({ method: 'DELETE', url: `${CONSENTS}/TERMS` })).statusCode).toBe(401);

    const s = await login();
    await svc.app.get(EndSession).run({ sessionId: s.sessionId, accountId: s.accountId });
    const d = await deleteConsent(s, 'MARKETING');
    expect(d.statusCode).toBe(401);
    expect(d.headers['www-authenticate']).toBeTruthy();
  });

  test('SCR017_철회⑦_선택_동의가_아닌_종류는_400이고_유스케이스도_같은_규칙을_지킨다', async () => {
    const s = await login();
    for (const kind of ['TERMS', 'PRIVACY_REQUIRED', 'UNKNOWN']) expect((await deleteConsent(s, kind)).statusCode).toBe(400);
    expect(store.consentsOf(s.accountId)).toEqual([]);
    await expect(svc.app.get(DeleteIdentityConsent).run({ accountId: s.accountId, sessionId: s.sessionId, kind: 'TERMS' })).rejects.toThrow(ConsentError);
  });
});
