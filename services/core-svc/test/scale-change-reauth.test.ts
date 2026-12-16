// 간격 예외 재인증(JwksScaleChangeReauth) 시험. 실제 서명·JWKS 경로로 토큰을 보고, 같은 확인기를 규모 올리기 HTTP에 끼워 끝까지 본다.
// 정본: docs/security/authz-matrix.md §6 '회차 규모 올리기의 간격 예외'(계정·세션·작업 묶음 OPS_COMMAND·패스키·한 번 쓰기,
// 없거나 틀리면 403 reauth-required, 확인기 장애는 503 reauth-unavailable), docs/api/guidelines.md §7, openapi createOpsEventScaleChange.
import 'reflect-metadata';
import { createSign, generateKeyPairSync, type KeyObject, randomUUID } from 'node:crypto';
import { createService, fakeClock, MemoryReauthJtiStore, type ReauthJtiStore } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { JwksScaleChangeReauth } from '../src/modules/catalog/adapters/jwks-scale-change-reauth.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import { FakeIdentity, NOW_MS, quiet } from './support.js';

const ISS = 'https://identity.scale-test';
const JWKS_URL = `${ISS}/internal/jwks/admin.json`;
const clock = fakeClock({ now: NOW_MS });
const nowS = () => Math.floor(clock.now() / 1000);
const ME = { accountId: randomUUID(), sessionId: randomUUID() };

interface Key {
  kid: string;
  priv: KeyObject;
  pub: Record<string, unknown>;
}
function key(kid: string): Key {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { kid, priv: privateKey, pub: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'ES256', use: 'sig' } };
}
const admin = key('admin-1');
/** 묶음에 없는 개인 키. kid만 같게 적는다 */
const forged: Key = { ...key('forged'), kid: 'admin-1' };

const b64 = (v: string | Buffer): string => Buffer.from(v).toString('base64url');
/** 관제 재인증 토큰(aud ops, act OPS_COMMAND, 비밀번호·TOTP·패스키). over로 칸을 바꾼다 */
function sign(me: { accountId: string; sessionId: string }, over: Record<string, unknown> = {}, o: { key?: Key; typ?: string } = {}): string {
  const k = o.key ?? admin;
  const header = b64(JSON.stringify({ alg: 'ES256', typ: o.typ ?? 'reauth+jwt', kid: k.kid }));
  const payload = b64(
    JSON.stringify({ iss: ISS, sub: me.accountId, aud: 'ops', iat: nowS(), exp: nowS() + 180, sid: me.sessionId, jti: randomUUID(), act: 'OPS_COMMAND', factors: ['password', 'totp', 'passkey'], ...over }),
  );
  const signature = createSign('SHA256').update(`${header}.${payload}`).sign({ key: k.priv, dsaEncoding: 'ieee-p1363' });
  return `${header}.${payload}.${b64(signature)}`;
}

/** 틀린 토큰: 이름 → 토큰 */
const badTokens = (me: { accountId: string; sessionId: string }): Record<string, string | undefined> => ({
  없음: undefined,
  빈칸: ' ',
  엉터리: 'not-a-token',
  '다른 키 서명': sign(me, {}, { key: forged }),
  '액세스 토큰': sign(me, {}, { typ: 'at+jwt' }),
  만료: sign(me, { exp: nowS() - 1 }),
  '다른 계정': sign(me, { sub: randomUUID() }),
  '다른 세션': sign(me, { sid: randomUUID() }),
  '파트너 대상': sign(me, { aud: 'partner' }),
  '다른 작업 묶음 BOOKER_EXPORT': sign(me, { act: 'BOOKER_EXPORT' }),
  '다른 작업 묶음 APPROVAL': sign(me, { act: 'APPROVAL' }),
  '패스키 없음': sign(me, { factors: ['password', 'totp'] }),
});

/** identity 공개키 묶음 대역. down이면 연결 오류다 */
function jwks(): { fetch: typeof fetch; urls: string[]; down: boolean } {
  const state = {
    urls: [] as string[],
    down: false,
    fetch: (async (input: string | URL | Request) => {
      state.urls.push(input instanceof Request ? input.url : String(input));
      if (state.down) throw new TypeError('fetch failed');
      return new Response(JSON.stringify({ keys: [admin.pub] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch,
  };
  return state;
}
class BrokenJtiStore implements ReauthJtiStore {
  async claim(): Promise<boolean> {
    throw new Error('ECONNRESET');
  }
}
const verifier = (o: { jti?: ReauthJtiStore; fetch?: typeof fetch } = {}) =>
  new JwksScaleChangeReauth({ jwksUrl: JWKS_URL, issuer: ISS, clock, jti: o.jti ?? new MemoryReauthJtiStore(), fetch: o.fetch ?? jwks().fetch });

describe('C-T43 ⑭ 간격 예외 재인증 확인기', () => {
  test('C-T43 ⑭ 세부 1 [ASVS v5.0.0-8.3.1] 재인증 토큰의 대상·작업 묶음·세션·계정·패스키·한 번 쓰기를 본다', async () => {
    const keys = jwks();
    const reauth = verifier({ fetch: keys.fetch });
    const token = sign(ME);
    expect(await reauth.verify(token, ME)).toBe(true);
    expect(keys.urls).toEqual([JWKS_URL]);
    expect(await reauth.verify(token, ME), '이미 쓴 토큰').toBe(false);
    const answers: Record<string, boolean> = {};
    for (const [name, bad] of Object.entries(badTokens(ME))) answers[name] = await reauth.verify(bad, ME);
    expect(answers).toEqual(Object.fromEntries(Object.keys(answers).map((name) => [name, false])));
    expect(Object.keys(answers)).toHaveLength(12);
    expect(await reauth.verify(sign(ME), ME), '새 토큰').toBe(true);
  });

  test('C-T43 ⑭ 세부 2 키 묶음이나 한 번 쓰기 저장소를 못 읽으면 거짓이 아니라 던진다', async () => {
    const keys = jwks();
    keys.down = true;
    await expect(verifier({ fetch: keys.fetch }).verify(sign(ME), ME)).rejects.toThrow();
    await expect(verifier({ jti: new BrokenJtiStore() }).verify(sign(ME), ME)).rejects.toThrow();
  });
});

describe('C-T43 ⑭ 실제 토큰으로 규모 올리기', () => {
  let svc: Awaited<ReturnType<typeof createService>> | undefined;
  afterEach(async () => {
    await svc?.close();
    svc = undefined;
  });

  /** 29분 앞에 다른 LARGE가 있는 MEDIUM 회차 하나와 commander 하나 */
  async function start(reauth?: JwksScaleChangeReauth) {
    const repo = new MemoryCatalogRepository();
    const identity = new FakeIdentity();
    const promoterId = randomUUID();
    repo.sellerNames.set(promoterId, '(주)피켓공연');
    const seed = (openAt: Date, scale: 'LARGE' | 'MEDIUM'): string => {
      const productionId = randomUUID();
      const eventId = randomUUID();
      repo.productions.set(productionId, { id: productionId, promoterId, placeId: randomUUID(), title: '겨울 콘서트', genre: '콘서트', saleReview: 'APPROVED', saleApprovedAt: new Date('2026-11-01T00:00:00.000Z') });
      repo.events.set(eventId, { id: eventId, productionId, venueId: randomUUID(), openAt, startsAt: new Date('2026-12-24T10:00:00.000Z'), status: 'SCHEDULED' });
      repo.eventScales.set(eventId, scale);
      return eventId;
    };
    const open = new Date('2026-12-01T11:00:00.000Z');
    seed(new Date(open.getTime() - 29 * 60_000), 'LARGE');
    const eventId = seed(open, 'MEDIUM');
    svc = await createService({
      name: 'core-svc',
      module: AppModule.register({ memory: true, catalog: repo, ...(reauth ? { scaleChangeReauth: reauth } : {}) }),
      env: { PEAKET_ENV: 'ci' },
      clock,
      logDestination: quiet(),
      adminAuthz: identity,
    });
    const headers = identity.ops('commander');
    const me = { accountId: headers['x-user-id']!, sessionId: headers['x-session-id']! };
    const raise = async (token: string | undefined): Promise<string> => {
      const r = await svc!.http.inject({
        method: 'POST',
        url: `/v1/ops/events/${eventId}/scale-changes`,
        headers: { ...headers, 'content-type': 'application/json', ...(token === undefined ? {} : { 'x-reauth-token': token }) },
        payload: JSON.stringify({ scale: 'LARGE', reason: '간격 예외', intervalException: true }),
      });
      return r.statusCode === 200 ? '200' : `${r.statusCode} ${String((JSON.parse(r.payload) as { type?: string }).type).split('/').at(-1)}`;
    };
    return { me, raise, scale: () => ({ scale: repo.eventScales.get(eventId), version: repo.eventVersions.get(eventId) ?? 1 }) };
  }

  test('C-T43 ⑭ 세부 3 틀린 토큰은 모두 403이고 규모가 그대로며, 올바른 토큰은 한 번만 통한다', async () => {
    const jti = new MemoryReauthJtiStore();
    const s = await start(verifier({ jti }));
    const used = sign(s.me);
    expect(await verifier({ jti }).verify(used, s.me)).toBe(true);
    const tokens = { ...badTokens(s.me), '이미 쓴 토큰': used };
    const answers: Record<string, string> = {};
    for (const [name, token] of Object.entries(tokens)) answers[name] = await s.raise(token);
    expect(answers).toEqual(Object.fromEntries(Object.keys(tokens).map((name) => [name, '403 reauth-required'])));
    expect(s.scale()).toEqual({ scale: 'MEDIUM', version: 1 });
    expect(await s.raise(sign(s.me))).toBe('200');
    expect(s.scale()).toEqual({ scale: 'LARGE', version: 2 });
  });

  test('C-T43 ⑭ 세부 4 키 묶음이나 한 번 쓰기 저장소 장애는 503이고 규모가 그대로다', async () => {
    const keys = jwks();
    keys.down = true;
    const noKeys = await start(verifier({ fetch: keys.fetch }));
    expect(await noKeys.raise(sign(noKeys.me))).toBe('503 reauth-unavailable');
    expect(noKeys.scale()).toEqual({ scale: 'MEDIUM', version: 1 });
    await svc!.close();
    const noJti = await start(verifier({ jti: new BrokenJtiStore() }));
    expect(await noJti.raise(sign(noJti.me))).toBe('503 reauth-unavailable');
    expect(noJti.scale()).toEqual({ scale: 'MEDIUM', version: 1 });
  });

  test('C-T43 ⑭ 세부 5 확인기를 잇지 않은 조립은 올바른 토큰도 403으로 닫힌다', async () => {
    const s = await start();
    expect(await s.raise(sign(s.me))).toBe('403 reauth-required');
    expect(s.scale()).toEqual({ scale: 'MEDIUM', version: 1 });
  });
});
