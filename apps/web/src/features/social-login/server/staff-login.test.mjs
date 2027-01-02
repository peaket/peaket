// 현장 스태프 웹의 재인증 경로(docs/features/identity.md §7.1 '스태프 재인증', §12 I-T85 ⑥, ADR-0541).
// 모의 OIDC 제공자와 실제 스태프 토큰 서명·공개키 주소를 쓰고, identity 호출만 대역이다(그쪽 규칙은 services/identity-svc 시험이 본다).
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { CLIENT, serve, startMockOP } from '../../../../scripts/mock-oidc.mjs';
import { createStaffLogin } from './staff-login.ts';
import { Browser, formPost, TOKEN_ISSUER } from './testing.mjs';

const ME = { accountId: '0190f3a1-7c2e-7a00-8000-00000000a001', sessionId: '0190f3a1-7c2e-7a00-8000-00000000b001' };
const STAFF_AT = '__Secure-peaket_staff_at';
const PROGRESS = '__Host-peaket_staff_oidc';
const RESULT = '__Host-peaket_staff_reauth';
let op;
let jwks;
let web;
let app;
let sign;
const logs = [];
const issued = [];
let created = 0;
let answer;

before(async () => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'staff-test', alg: 'ES256', use: 'sig' };
  sign = (aud = 'staff', expSec = 900) =>
    new SignJWT({ sid: ME.sessionId }).setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'staff-test' }).setIssuer(TOKEN_ISSUER).setSubject(ME.accountId).setAudience(aud).setIssuedAt().setExpirationTime(Math.floor(Date.now() / 1000) + expSec).sign(privateKey);
  op = await startMockOP();
  jwks = await serve(() => Response.json({ keys: [jwk] }));
  web = await serve((req) => {
    const path = new URL(req.url).pathname;
    if (path === '/staff/auth/reauth/token') return app.reauthToken(req);
    const m = /^\/staff\/auth\/(reauth\/|callback\/)?([a-z]+)$/.exec(path);
    if (!m) return new Response('화면');
    return m[1] === 'reauth/' ? app.reauthStart(req, m[2]) : m[1] ? app.callback(req, m[2]) : app.start(req, m[2]);
  });
  app = createStaffLogin(
    {
      env: 'ci',
      origin: 'http://fan.test',
      staffOrigin: web.url,
      secret: Buffer.alloc(32, 9),
      providers: Object.fromEntries(['kakao', 'naver', 'google'].map((p) => [p, { issuer: op.issuer(p), clientId: CLIENT[p].id, clientSecret: CLIENT[p].secret }])),
      identityAddress: '127.0.0.1:1',
      staffJwksUrl: `${jwks.url}/staff.json`,
      tokenIssuer: TOKEN_ISSUER,
    },
    {
      log: (event, fields) => logs.push({ event, ...fields }),
      identity: {
        createSession: async () => {
          created++;
          return { kind: 'session', session: { accessToken: await sign(), refreshToken: 'rt', refreshExpiresAt: Date.now() + 86_400_000, newAccount: false } };
        },
        issueReauthToken: async (i) => {
          issued.push(i);
          return answer();
        },
      },
    },
  );
});
after(async () => {
  await Promise.all([op?.close(), jwks?.close(), web?.close()]);
});
beforeEach(() => {
  logs.length = 0;
  issued.length = 0;
  created = 0;
  answer = () => ({ result: 'ISSUED', token: 'tok-staff', expiresAt: Date.now() + 300_000 });
  Object.assign(op.mode, { staleAuthTime: false, badSignature: false });
});

const signedIn = async () => {
  const b = new Browser();
  await b.go(`${web.url}/staff/auth/kakao`, formPost(web.url, { returnTo: '/staff' }));
  assert.ok(b.get(STAFF_AT));
  created = 0;
  return b;
};
const reauth = (b, provider = 'kakao', origin = web.url) => b.go(`${web.url}/staff/auth/reauth/${provider}`, formPost(origin, { returnTo: '/staff' }));
const pickup = (b, origin = web.url) => b.go(`${web.url}/staff/auth/reauth/token`, { method: 'POST', headers: { origin } });

test('I-T85 ⑥ 스태프 재인증은 제공자에 다시 로그인을 시키고, 지금 세션으로 SCANNER_SESSION_END 토큰을 받아 한 번만 준다 [ASVS v5.0.0-7.5.2]', async () => {
  const b = await signedIn();
  const r = await reauth(b);
  assert.equal(op.lastAuthorize.kakao.prompt, 'login');
  assert.equal(new URL(r.trail.at(-1).url).pathname, '/staff');
  assert.equal(issued.length, 1);
  assert.deepEqual({ ...issued[0], clientIp: undefined, userAgent: undefined }, { ...ME, provider: 'kakao', providerUserId: op.users.kakao.sub, strength: 'verified', operation: 'SCANNER_SESSION_END', clientIp: undefined, userAgent: undefined });
  // 새 세션을 만들지 않고 진행 쿠키를 지운다. 토큰은 주소에 싣지 않는다
  assert.equal(created, 0);
  assert.equal(b.get(PROGRESS), undefined);
  assert.ok(!r.trail.some((t) => `${t.url}${t.location ?? ''}`.includes('tok-staff')));
  assert.match(r.trail.at(-2).setCookie.find((c) => c.startsWith(`${RESULT}=`)), /HttpOnly; Secure; SameSite=Strict/);
  const got = await pickup(b);
  assert.equal(got.res.status, 200);
  assert.equal(got.res.headers.get('cache-control'), 'no-store');
  assert.equal(JSON.parse(got.text).reauthToken, 'tok-staff');
  assert.equal((await pickup(b)).res.status, 404);
});

test('I-T85 ⑥ 스태프 토큰이 없거나 만료됐거나 팬 것이면 제공자로 가지 않고 스태프 로그인 화면으로 간다', async () => {
  for (const token of [undefined, await sign('staff', -60), await sign('fan')]) {
    const res = await fetch(`${web.url}/staff/auth/reauth/kakao`, { ...formPost(web.url, { returnTo: '/staff' }), redirect: 'manual', headers: { ...formPost(web.url, {}).headers, ...(token ? { cookie: `${STAFF_AT}=${token}` } : {}) } });
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), '/staff/login?next=%2Fstaff');
    assert.deepEqual(res.headers.getSetCookie(), []);
  }
});

test('I-T85 ⑥ 다른 출처의 시작과 결과 받기는 403이다 [ASVS v5.0.0-3.5.1]', async () => {
  const b = await signedIn();
  assert.equal((await reauth(b, 'kakao', 'https://evil.test')).res.status, 403);
  assert.equal((await pickup(b, 'https://evil.test')).res.status, 403);
  assert.equal(issued.length, 0);
});

test('I-T85 ⑥ 재인증이 실패하면 떠난 화면으로 돌아와 이유를 주고 스태프 세션은 그대로다', async () => {
  const cases = [
    ['다른 계정', () => (answer = () => ({ result: 'ACCOUNT_MISMATCH' })), 'reauth-account-mismatch', 1],
    ['다시 묻지 않음', () => (op.mode.staleAuthTime = true), 'reauth-stale', 0],
    ['identity 거절', () => (answer = () => { throw Object.assign(new Error('x'), { code: 9 }); }), 'reauth-failed', 1],
    ['ID 토큰 서명 틀림', () => (op.mode.badSignature = true), 'reauth-failed', 0],
  ];
  for (const [what, arrange, type, calls] of cases) {
    const b = await signedIn();
    issued.length = 0;
    arrange();
    const r = await reauth(b);
    assert.equal(new URL(r.trail.at(-1).url).pathname, '/staff', what);
    const got = await pickup(b);
    assert.equal(got.res.status, 409, what);
    assert.equal(JSON.parse(got.text).type, `https://peaket.example/problems/${type}`, what);
    assert.equal(issued.length, calls, what);
    assert.ok(b.get(STAFF_AT), what);
    Object.assign(op.mode, { staleAuthTime: false, badSignature: false });
    answer = () => ({ result: 'ISSUED', token: 't', expiresAt: 1 });
  }
});
