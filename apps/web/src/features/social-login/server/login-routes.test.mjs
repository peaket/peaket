// 소비자 웹 앱 서버의 로그인 경로(docs/features/identity.md §2 '웹 앱 서버 경로', §3, §7.1, ADR-0119, I-T71·I-T72·I-T54).
// 모의 OIDC 제공자(scripts/mock-oidc.mjs)와 identity SessionService 대역(gRPC)을 띄우고, 쿠키 모음을 가진 브라우저 흉내로 누른다.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CLIENT, serve, startMockOP } from '../../../../scripts/mock-oidc.mjs';
import { createSocialLogin, LOGIN_ROUTES } from './index.ts';
import { deriveLoginKeys } from './keys.ts';
import { seal, unseal } from './sealed.ts';
import { Browser, formPost, startIdentityStub, TOKEN_ISSUER } from './testing.mjs';

let op;
let identity;
let web;
let app;
let clock;
const logs = [];
const SECRET = Buffer.alloc(32, 9);
const AT = '__Secure-peaket_at';
const RT = '__Secure-peaket_rt';
const OIDC = '__Host-peaket_oidc';
const REAUTH = '__Host-peaket_reauth';
const LINK = '__Host-peaket_link';
const PROVIDER = { kakao: 'PROVIDER_KAKAO', naver: 'PROVIDER_NAVER', google: 'PROVIDER_GOOGLE' };

const config = (origin) => ({
  env: 'ci',
  origin,
  secret: SECRET,
  cookieDomain: undefined,
  providers: Object.fromEntries(['kakao', 'naver', 'google'].map((p) => [p, { issuer: op.issuer(p), clientId: CLIENT[p].id, clientSecret: CLIENT[p].secret }])),
  identityAddress: identity.address,
  fanJwks: identity.jwks,
  tokenIssuer: TOKEN_ISSUER,
});

before(async () => {
  op = await startMockOP();
  identity = await startIdentityStub();
  web = await serve((req) => app.dispatch(req));
  clock = { offset: 0 };
  app = createSocialLogin(config(web.url), { now: () => Date.now() + clock.offset, log: (event, fields) => logs.push({ event, ...fields }) });
});

after(async () => {
  app?.close();
  await Promise.all([op?.close(), identity?.close(), web?.close()]);
});

beforeEach(() => {
  Object.assign(op.mode, { tokenStatus: 0, tokenDelayMs: 0, onToken: null, kakaoUnverified: false, kakaoUserinfoFails: false, wrongIss: false, wrongAud: false, naverIdMismatch: false, badSignature: false, otherNonce: false, expired: false, discoveryIssuer: false, staleAuthTime: false, googleAuthTime: true });
  Object.assign(identity.mode, { endFails: false, createFails: false, proposeFor: null, addResult: null, addFails: false });
  op.users.kakao.sub = '4000001';
  clock.offset = 0;
  logs.length = 0;
  identity.calls.length = 0;
});

const login = (b, provider = 'kakao', fields = {}, origin = web.url) => b.go(`${web.url}/login/${provider}`, formPost(origin, { returnTo: '/my/tickets', ...fields }));
/** 실패 사건만(성공 사건 login.completed 등은 뺀다) */
const failures = () => logs.filter((l) => l.event.endsWith('.failed'));
const lastCall = (method) => identity.calls.filter((c) => c.method === method).at(-1)?.request;
/**
 * 로그인 목적의 실패는 로그인 화면(SCR-004)의 상태로 303이다(ADR-0202 결정 4): '에러'는 error=failed, 끊긴 공급자는 error=down&provider=.
 * 이유 범주는 서버 로그에만 남고 주소에는 싣지 않는다. 그 이동 한 번을 돌려준다
 */
function toLoginScreen(r, { error = 'failed', provider, next = '/' } = {}, m = '') {
  const trail = r.trail ?? [{ status: r.status, location: r.headers.get('location'), setCookie: r.headers.getSetCookie() }];
  const hop = trail.find((t) => t.location?.startsWith('/login?'));
  assert.ok(hop, `로그인 화면으로 가지 않았다 ${m} ${JSON.stringify(trail.map((t) => [t.status, t.location]))}`);
  assert.equal(hop.status, 303, m);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(hop.location.slice('/login?'.length))), { next, error, ...(provider ? { provider } : {}) }, m);
  return hop;
}

/** 콜백 직전에서 멈춘 로그인(코드·state를 손에 쥔다) */
async function stopAtCallback(b, provider = 'kakao') {
  const start = await b.go(`${web.url}/login/${provider}`, { ...formPost(web.url, { returnTo: '/' }), follow: false });
  const toOp = start.res.headers.get('location');
  const back = await fetch(toOp, { redirect: 'manual' });
  return new URL(back.headers.get('location'));
}

test('I-T71_① FR-001 세 제공자 로그인은 identity 세션 쿠키 둘만 주고 돌아갈 주소로 보낸다 [ASVS v5.0.0-3.3.1] [ASVS v5.0.0-3.3.4] [ASVS v5.0.0-10.1.1]', async () => {
  for (const p of ['kakao', 'naver', 'google']) {
    const b = new Browser();
    const r = await login(b, p, { deviceId: 'dev-AAAAAAAAAAAAAAAAAA' });
    const final = r.trail.at(-1);
    assert.equal(r.trail[0].status, 303);
    assert.match(final.url, /\/signup\/consent\?next=%2Fmy%2Ftickets$/, `${p}: 처음 로그인은 가입 화면(SCR-005)으로`);
    assert.deepEqual(b.names(), [AT, RT], `${p}: identity 밖 쿠키가 없다`);
    const at = b.get(AT).attrs;
    assert.equal(at.path, '/');
    assert.equal(at.samesite, 'Strict');
    assert.ok(at.httponly && at.secure);
    assert.equal(b.get(RT).attrs.path, '/v1/identity/access-tokens');
    const req = lastCall('CreateSession');
    assert.equal(req.provider, PROVIDER[p]);
    assert.equal(req.provider_user_id, op.users[p].sub);
    assert.equal(req.device_id, 'dev-AAAAAAAAAAAAAAAAAA');
    // 멱등 키는 state를 앱 서버 키로 HMAC한 값이다(state 원문을 보내지 않는다)
    assert.match(req.idempotency_key, /^[A-Za-z0-9_-]{43}$/);
    const state = new URL(r.trail[1].url).searchParams.get('state');
    assert.notEqual(req.idempotency_key, state);
    // 제공자 토큰은 보내지 않는다(asvs 10.1.1)
    assert.ok(!JSON.stringify(req).includes('eyJ'));
    if (p === 'naver') assert.deepEqual([req.email, req.email_verified], ['fan@naver.test', false]);
    else assert.deepEqual([req.email, req.email_verified], [op.users[p].email, true]);
  }
  // 두 번째 로그인은 가입 화면을 건너뛰고 돌아갈 주소로 간다
  const again = await login(new Browser(), 'kakao');
  assert.equal(new URL(again.trail.at(-1).url).pathname, '/my/tickets');
});

test('I-T2 제공자 액세스 토큰과 ID 토큰은 identity 요청·앱 서버 로그·브라우저 쿠키·화면 주소에 하나도 남지 않는다', async () => {
  const issued = [];
  op.mode.onIssue = (...tokens) => issued.push(...tokens);
  try {
    for (const p of ['kakao', 'naver', 'google']) {
      const b = new Browser();
      const r = await login(b, p);
      assert.ok(b.names().includes(AT), `${p}: 로그인이 끝나지 않았다`);
      const places = {
        identity: JSON.stringify(identity.calls),
        logs: JSON.stringify(logs),
        cookies: JSON.stringify(b.names().map((n) => b.get(n))),
        trail: JSON.stringify(r.trail.map((t) => [t.url, t.location, t.setCookie])),
      };
      assert.equal(issued.length >= 2, true, `${p}: 제공자가 토큰을 주지 않았다`);
      for (const token of issued) for (const [where, text] of Object.entries(places)) assert.ok(!text.includes(token), `${p}: 제공자 토큰이 ${where}에 남았다`);
    }
  } finally {
    op.mode.onIssue = null;
  }
});

test('[ASVS v5.0.0-3.3.5] 로그인 진행 쿠키와 세션 쿠키의 이름과 값은 합쳐 4,096바이트를 넘지 않는다(가장 긴 돌아갈 주소·기기 값)', async () => {
  const b = new Browser();
  const returnTo = `/events/${'e'.repeat(480)}`;
  const start = await b.go(`${web.url}/login/kakao`, { ...formPost(web.url, { returnTo, deviceId: 'd'.repeat(64) }), follow: false });
  assert.equal(start.res.status, 303);
  await login(b, 'google', { returnTo, deviceId: 'd'.repeat(64) });
  const sizes = [start.res.headers.getSetCookie(), b.names().map((n) => `${n}=${b.get(n).value}`)].flat().map((c) => c.split(';')[0]);
  assert.ok(sizes.length >= 3, `쿠키를 모으지 못했다: ${sizes.length}`);
  for (const c of sizes) assert.ok(Buffer.byteLength(c, 'utf8') <= 4096, `${c.split('=')[0]}: ${Buffer.byteLength(c, 'utf8')}바이트`);
});

test('I-T71_① 돌아갈 주소는 같은 출처 경로만 받는다 [ASVS v5.0.0-3.7.2]', async () => {
  for (const bad of ['//evil.example/x', 'https://evil.example/', '/\\evil.example', 'javascript:alert(1)']) {
    const r = await login(new Browser(), 'kakao', { returnTo: bad });
    assert.equal(new URL(r.trail.at(-1).url).pathname, '/', bad);
    assert.equal(new URL(r.trail.at(-1).url).host, new URL(web.url).host, bad);
  }
});

test('I-T71_① 다른 출처의 로그인 시작은 거절하고 진행 쿠키를 주지 않는다', async () => {
  const b = new Browser();
  const r = await login(b, 'kakao', {}, 'https://evil.example');
  assert.equal(r.res.status, 403);
  assert.deepEqual(b.names(), []);
  const none = await b.go(`${web.url}/login/kakao`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'returnTo=/' });
  assert.equal(none.res.status, 403);
});

test('I-T71_② 진행 쿠키 없는 다른 브라우저의 콜백은 거절한다 [ASVS v5.0.0-10.1.2]', async () => {
  const cb = await stopAtCallback(new Browser());
  const other = new Browser();
  const r = await other.go(cb.toString());
  toLoginScreen(r);
  assert.deepEqual(other.names(), []);
  assert.equal(lastCall('CreateSession'), undefined);
  assert.deepEqual(logs.map((l) => [l.event, l.reason]), [['login.failed', 'progress']]);
});

test('I-T71_③ state를 바꾸거나 진행 쿠키를 고치거나 다시 쓴 콜백은 거절한다 [ASVS v5.0.0-10.1.2] [ASVS v5.0.0-10.2.1]', async () => {
  const b = new Browser();
  const cb = await stopAtCallback(b);
  const changed = new URL(cb);
  changed.searchParams.set('state', 'other-state');
  const saved = b.get(OIDC).value;
  const r1 = await b.go(changed.toString());
  toLoginScreen(r1);
  // 실패해도 진행 쿠키는 지운다(한 번만 쓴다)
  assert.equal(b.get(OIDC), undefined);

  // 떠 둔 쿠키를 한 글자 바꿔 다시 넣는다
  const tampered = new Browser();
  tampered.store(web.url, [`${OIDC}=${saved.slice(0, -2)}${saved.at(-2) === 'A' ? 'B' : 'A'}${saved.at(-1)}; Path=/`]);
  toLoginScreen(await tampered.go(cb.toString()));

  // 정상 콜백 뒤 떠 둔 쿠키로 같은 콜백을 다시 보낸다(코드는 이미 쓰였다)
  const ok = new Browser();
  const cb2 = await stopAtCallback(ok);
  const kept = ok.get(OIDC).value;
  assert.equal((await ok.go(cb2.toString())).trail[0].status, 303);
  const replay = new Browser();
  replay.store(web.url, [`${OIDC}=${kept}; Path=/`]);
  toLoginScreen(await replay.go(cb2.toString()));
  assert.deepEqual(failures().map((l) => l.reason), ['state', 'progress', 'id_token']);
});

test('I-T71_③ 다른 제공자의 콜백 주소로 보낸 콜백은 코드를 교환하지 않고 거절한다(혼동 공격, [ASVS v5.0.0-10.2.2])', async () => {
  const b = new Browser();
  const cb = await stopAtCallback(b, 'kakao');
  const mixed = new URL(`/login/callback/google${cb.search}`, web.url);
  const r = await b.go(mixed.toString());
  toLoginScreen(r);
  assert.deepEqual(failures().map((l) => [l.provider, l.reason]), [['google', 'progress']]);
  assert.equal(b.get(OIDC), undefined);
});

test('I-T71_③④ 다른 nonce·만료·다른 issuer·다른 aud·JWKS에 없는 키의 ID 토큰은 거절한다 [ASVS v5.0.0-6.8.2] [ASVS v5.0.0-10.5.1] [ASVS v5.0.0-10.5.4]', async () => {
  for (const m of ['otherNonce', 'expired', 'wrongIss', 'wrongAud', 'badSignature']) {
    op.mode[m] = true;
    const b = new Browser();
    const r = await login(b);
    op.mode[m] = false;
    toLoginScreen(r, { next: '/my/tickets' }, m);
    assert.deepEqual(b.names(), [], m);
  }
  assert.equal(lastCall('CreateSession'), undefined);
  assert.ok(logs.every((l) => l.event === 'login.failed' && l.reason === 'id_token'));
});

test('I-T71_④ 발견 문서의 issuer가 다르면 로그인 시작에서 막는다 [ASVS v5.0.0-10.5.3]', async () => {
  // 발견 문서는 처리기마다 한 번 읽어 기억하므로, 아직 읽지 않은 새 처리기로 본다
  const fresh = createSocialLogin(config(web.url), { log: (event, fields) => logs.push({ event, ...fields }) });
  const start = () => fresh.dispatch(new Request(`${web.url}/login/google`, formPost(web.url, { returnTo: '/' })));
  try {
    op.mode.discoveryIssuer = true;
    const r = await start();
    // 공급자를 쓸 수 없다: 그 버튼 아래 '제공자 장애' 상태
    toLoginScreen(r, { error: 'down', provider: 'google' });
    assert.deepEqual(r.headers.getSetCookie(), []);
    assert.deepEqual(logs.map((l) => [l.event, l.reason]), [['login.failed', 'discovery']]);
    // 실패한 발견 문서는 기억하지 않는다: 고쳐지면 바로 된다
    op.mode.discoveryIssuer = false;
    assert.match((await start()).headers.get('location') ?? '', /^http:\/\/127\.0\.0\.1:\d+\/google\/authorize\?/);
  } finally {
    fresh.close();
  }
});

test('I-T71_⑤ 로그아웃은 identity 세션을 끝내고 쿠키를 지워 identity 밖 쿠키가 0이다 [ASVS v5.0.0-7.4.1]', async () => {
  const b = new Browser();
  await login(b);
  const created = lastCall('CreateSession');
  const r = await b.go(`${web.url}/logout`, { method: 'POST', headers: { origin: web.url } });
  assert.equal(r.trail[0].status, 303);
  assert.deepEqual(b.names(), []);
  const end = lastCall('EndSession');
  assert.ok(end.session_id && end.account_id);
  assert.ok(identity.sessions.get(end.session_id).ended);
  assert.ok(created);
});

test('I-T71_⑤ 만료된 액세스 토큰으로도 로그아웃은 그 세션을 끝낸다', async () => {
  const b = new Browser();
  await login(b);
  clock.offset = 16 * 60_000;
  const r = await b.go(`${web.url}/logout`, { method: 'POST', headers: { origin: web.url } });
  assert.equal(r.trail[0].status, 303);
  assert.ok(identity.sessions.get(lastCall('EndSession').session_id).ended);
});

test('IR-25 로그아웃 HTTP x-request-id가 EndSession 메타데이터로 간다', async () => {
  const b = new Browser();
  await login(b);
  const r = await b.go(`${web.url}/logout`, { method: 'POST', headers: { origin: web.url, 'x-request-id': 'logout-http-ir25' } });
  assert.equal(r.trail[0].status, 303);
  const call = identity.calls.filter((c) => c.method === 'EndSession').at(-1);
  assert.equal(call.metadata['x-request-id'], 'logout-http-ir25');
});

test('I-T71_⑤ 서명이 맞지 않는 액세스 토큰으로는 identity를 부르지 않고 쿠키만 지운다', async () => {
  const b = new Browser();
  await login(b);
  const forged = `${b.get(AT).value.slice(0, -4)}AAAA`;
  b.store(web.url, [`${AT}=${forged}; Path=/`]);
  const r = await b.go(`${web.url}/logout`, { method: 'POST', headers: { origin: web.url } });
  assert.equal(r.trail[0].status, 303);
  assert.equal(lastCall('EndSession'), undefined);
  assert.deepEqual(b.names(), []);
});

test('I-T71_⑥ 네이버 사용자 정보 id가 ID 토큰 sub와 다르면 막는다', async () => {
  op.mode.naverIdMismatch = true;
  const b = new Browser();
  const r = await login(b, 'naver');
  toLoginScreen(r, { next: '/my/tickets' });
  assert.deepEqual(b.names(), []);
  assert.deepEqual(logs.map((l) => l.reason), ['userinfo']);
});

test('I-T71_⑦ 요청 호스트가 내부 주소여도 공개 출처의 콜백 주소로 코드를 교환한다', async () => {
  const b = new Browser();
  const cb = await stopAtCallback(b);
  // 프록시가 내부 주소로 넘긴 요청처럼 호스트만 바꿔 처리기에 바로 넣는다
  const internal = new URL(`${cb.pathname}${cb.search}`, 'http://10.0.3.7:3000');
  const res = await app.dispatch(new Request(internal, { headers: { cookie: b.cookieHeader(web.url) } }));
  assert.equal(res.status, 303);
  assert.ok(res.headers.getSetCookie().some((c) => c.startsWith(`${AT}=`)));
});

test('I-T71_⑧ identity가 답하지 않으면 로그아웃은 쿠키를 지우고 503이다', async () => {
  const b = new Browser();
  await login(b);
  identity.mode.endFails = true;
  const r = await b.go(`${web.url}/logout`, { method: 'POST', headers: { origin: web.url } });
  assert.equal(r.res.status, 503);
  assert.deepEqual(b.names(), []);
  assert.deepEqual(failures().map((l) => [l.event, l.reason]), [['logout.failed', 'identity']]);
});

test('I-T71_⑧ identity가 답하지 않을 때 양식이 문서로 이동한 로그아웃은 쿠키를 지우고 홈으로 보내며 알린다(D25-8 lane2:29)', async () => {
  const b = new Browser();
  await login(b);
  identity.mode.endFails = true;
  const res = await app.dispatch(new Request(`${web.url}/logout`, { method: 'POST', headers: { origin: web.url, cookie: b.cookieHeader(web.url), 'sec-fetch-mode': 'navigate' } }));
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/?logout=incomplete');
  assert.ok(res.headers.getSetCookie().some((c) => c.startsWith(`${AT}=;`)));
  assert.deepEqual(failures().map((l) => [l.event, l.reason]), [['logout.failed', 'identity']]);
  identity.mode.endFails = false;
});

// F-05-1(ADR-0363 결정 8, docs/frontend.md §5.14.4 5번): 소비자 웹 앱 서버의 로그아웃 응답은 Clear-Site-Data "cache" 하나다.
// "cookies"(등록 도메인 전체 쿠키)·"storage"(월렛 입장 키)는 넣지 않는다. identity가 실패한 503에도 같다
test('FE-T47 ① 로그아웃 응답의 Clear-Site-Data는 "cache" 하나이고 identity가 실패한 503에도 같다 [ASVS v5.0.0-14.3.1]', async () => {
  for (const endFails of [false, true]) {
    const b = new Browser();
    await login(b);
    identity.mode.endFails = endFails;
    const res = await app.dispatch(new Request(`${web.url}/logout`, { method: 'POST', headers: { origin: web.url, cookie: b.cookieHeader(web.url) } }));
    assert.equal(res.status, endFails ? 503 : 303, String(endFails));
    assert.equal(res.headers.get('clear-site-data'), '"cache"', String(endFails));
    assert.doesNotMatch(res.headers.get('clear-site-data') ?? '', /cookies|storage|\*/);
    // 쿠키는 Set-Cookie 만료로만 지운다(같은 응답)
    assert.ok(res.headers.getSetCookie().length > 0, String(endFails));
  }
  identity.mode.endFails = false;
});

test('I-T71_⑨ 다른 출처의 로그아웃은 거절되고 세션이 그대로다', async () => {
  const b = new Browser();
  await login(b);
  const r = await b.go(`${web.url}/logout`, { method: 'POST', headers: { origin: 'https://evil.example' } });
  assert.equal(r.res.status, 403);
  assert.deepEqual(b.names(), [AT, RT]);
  assert.equal(lastCall('EndSession'), undefined);
});

test('I-T71_identity 세션 생성이 실패하면 이유 없이 실패하고 쿠키를 주지 않는다', async () => {
  identity.mode.createFails = true;
  const b = new Browser();
  const r = await login(b);
  // 이유를 싣지 않는다(주소는 next·error뿐)
  toLoginScreen(r, { next: '/my/tickets' });
  assert.deepEqual(b.names(), []);
  assert.deepEqual(logs.map((l) => [l.event, l.reason]), [['login.failed', 'identity']]);
});

test('ADR0119_모든 로그인 경로 응답은 캐시하지 않는다', async () => {
  const r = await login(new Browser());
  for (const step of r.trail.filter((t) => new URL(t.url).host === new URL(web.url).host && !t.url.includes('/my/'))) {
    // 대역 서버 너머 화면(돌아갈 주소)은 이 처리기가 아니다
    if (step.url.includes('/signup/') || step.url.endsWith('/my/tickets')) continue;
    assert.ok(step.status === 303 || step.status === 400, step.url);
  }
  const logout = await new Browser().go(`${web.url}/logout`, { method: 'POST', headers: { origin: web.url } });
  assert.equal(logout.trail[0].status, 303);
  const res = await app.dispatch(new Request(`${web.url}/login/kakao`, { method: 'POST', headers: { origin: web.url } }));
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

// ---- 재인증(identity §7.1, I-T54·I-T72) ----

/** 재인증 시작. 화면은 받는 쪽 작업의 웹 purpose를 꼭 싣는다(identity §7.1 ①, ADR-0293 결정 3). 기본은 설정의 탈퇴 */
async function reauth(b, provider = 'kakao', origin = web.url, purpose = 'account-withdraw') {
  return b.go(`${web.url}/reauth/${provider}`, formPost(origin, { returnTo: '/my/settings', purpose }));
}
const pickup = (b, origin = web.url) => b.go(`${web.url}/reauth/token`, { method: 'POST', headers: { origin } });

test('I-T54_① 카카오 재인증은 prompt=login이고 auth_time이 시작 뒤라 확인됨 토큰이다 [ASVS v5.0.0-6.8.4]', async () => {
  const b = new Browser();
  await login(b);
  const r = await reauth(b);
  assert.equal(op.lastAuthorize.kakao.prompt, 'login');
  assert.equal(new URL(r.trail.at(-1).url).pathname, '/my/settings');
  const req = lastCall('IssueReauthToken');
  assert.equal(req.strength, 'REAUTH_STRENGTH_VERIFIED');
  assert.equal(req.provider, 'PROVIDER_KAKAO');
  assert.equal(req.provider_user_id, '4000001');
  const p = await pickup(b);
  assert.equal(p.res.status, 200);
  const body = JSON.parse(p.text);
  assert.equal(body.provider, 'kakao');
  assert.equal(body.strength, 'verified');
  assert.match(body.reauthToken, /^reauth\.REAUTH_STRENGTH_VERIFIED\.PROVIDER_KAKAO\./);
  assert.equal(p.res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(logs.filter((l) => l.event.startsWith('reauth')).map((l) => [l.event, l.provider, l.strength]), [['reauth.completed', 'kakao', 'verified']]);
});

test('I-T54_② auth_time이 요청보다 이르면 거부하고 제공자 로그아웃 뒤 다시 시도를 안내한다 [ASVS v5.0.0-6.8.4]', async () => {
  const b = new Browser();
  await login(b);
  op.mode.staleAuthTime = true;
  await reauth(b);
  assert.equal(lastCall('IssueReauthToken'), undefined);
  const p = await pickup(b);
  assert.equal(p.res.status, 409);
  assert.deepEqual(JSON.parse(p.text), { type: 'https://peaket.example/problems/reauth-stale', title: '제공자 계정에서 로그아웃한 뒤 다시 시도해 주세요', status: 409 });
  assert.equal(p.res.headers.get('content-type'), 'application/problem+json');
  assert.deepEqual(logs.filter((l) => l.event === 'reauth.rejected').map((l) => [l.provider, l.reason]), [['kakao', 'stale']]);
});

test('I-T54_③ 네이버는 요청만 함, 구글은 auth_time이 있으면 확인됨·없으면 요청만 함이다', async () => {
  const cases = [
    ['naver', true, 'REAUTH_STRENGTH_REQUESTED'],
    ['google', true, 'REAUTH_STRENGTH_VERIFIED'],
    ['google', false, 'REAUTH_STRENGTH_REQUESTED'],
  ];
  for (const [p, googleAuthTime, strength] of cases) {
    op.mode.googleAuthTime = googleAuthTime;
    const b = new Browser();
    await login(b, p);
    await reauth(b, p);
    assert.equal(lastCall('IssueReauthToken').strength, strength, `${p} ${googleAuthTime}`);
    assert.equal((await pickup(b)).res.status, 200);
  }
  assert.equal(op.lastAuthorize.naver.prompt, 'login');
  assert.equal(op.lastAuthorize.google.prompt, 'select_account');
  assert.deepEqual(JSON.parse(op.lastAuthorize.google.claims), { id_token: { auth_time: { essential: true } } });
});

test('I-T54_다른 제공자 계정으로 다시 로그인하면 토큰 없이 계정 불일치다', async () => {
  const b = new Browser();
  await login(b);
  op.users.kakao.sub = '4000999';
  await reauth(b);
  const p = await pickup(b);
  assert.equal(p.res.status, 409);
  assert.equal(JSON.parse(p.text).type, 'https://peaket.example/problems/reauth-account-mismatch');
});

test('I-T54_로그인하지 않았거나 액세스 토큰이 만료됐으면 재인증을 시작하지 않는다', async () => {
  const none = await reauth(new Browser());
  assert.equal(none.res.status, 401);
  const b = new Browser();
  await login(b);
  clock.offset = 16 * 60_000;
  const expired = await reauth(b);
  assert.equal(expired.res.status, 401);
  assert.equal(b.get(OIDC), undefined);
  assert.equal((await reauth(b, 'kakao', 'https://evil.example')).res.status, 403);
});

test('I-T72_① 재인증 토큰은 Location·주소·Referer가 될 값에 실리지 않는다', async () => {
  const b = new Browser();
  await login(b);
  const r = await reauth(b);
  const token = (await (async () => {
    const c = b.get(REAUTH);
    assert.ok(c, '결과 쿠키가 있다');
    assert.equal(c.attrs.path, '/');
    assert.equal(c.attrs.samesite, 'Strict');
    assert.equal(c.attrs['max-age'], '60');
    assert.ok(c.attrs.httponly && c.attrs.secure && !c.attrs.domain);
    return JSON.parse((await pickup(b)).text).reauthToken;
  })());
  for (const t of r.trail) {
    assert.ok(!t.url.includes(token) && !(t.location ?? '').includes(token), t.url);
    assert.ok(!t.url.includes('reauth.'), t.url);
  }
});

test('I-T72_② 결과는 한 번만 준다', async () => {
  const b = new Browser();
  await login(b);
  await reauth(b);
  assert.equal((await pickup(b)).res.status, 200);
  assert.equal(b.get(REAUTH), undefined);
  const second = await pickup(b);
  assert.equal(second.res.status, 404);
  assert.equal(JSON.parse(second.text).type, 'https://peaket.example/problems/reauth-result-missing');
});

test('I-T72_③ 다른 출처는 결과를 받지 못하고 쿠키도 그대로다', async () => {
  const b = new Browser();
  await login(b);
  await reauth(b);
  assert.equal((await pickup(b, 'https://evil.example')).res.status, 403);
  assert.ok(b.get(REAUTH));
});

test('I-T72_④ 1분이 지난 결과는 없다', async () => {
  const b = new Browser();
  await login(b);
  await reauth(b);
  clock.offset = 61_000;
  assert.equal((await pickup(b)).res.status, 404);
});

test('경로표의 경로마다 app 아래 Next 경로 파일이 그 메서드를 내보낸다', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const r of LOGIN_ROUTES) {
    const file = new URL(`../../../../app/(request)${r.file}/route.ts`, import.meta.url);
    const text = await readFile(file, 'utf8');
    assert.match(text, new RegExp(`export (async )?function ${r.method}\\b|export const ${r.method}\\b`), r.file);
    assert.match(text, new RegExp(`\\.${r.handler}\\(`), r.file);
  }
});

// ---- 새 맥락 리뷰가 찾은 것의 재현 시험(2026-11-03) ----

test('I-T71_① 돌아갈 주소는 정본 safeNext 규칙을 따른다(%2f%2f·%5c, FE-T12)', async () => {
  for (const bad of ['/%2f%2fevil.example', '/%5c%5cevil.example', '/a/../%2f%2fevil']) {
    const r = await login(new Browser(), 'kakao', { returnTo: bad });
    const final = new URL(r.trail.at(-1).url);
    assert.ok(final.pathname === '/' || final.searchParams.get('next') === '/', bad);
  }
});

test('I-T71_⑤ 액세스 토큰 쿠키는 리프레시 토큰과 같은 수명이라 쉬었다 와도 로그아웃이 그 세션을 끝낸다', async () => {
  const b = new Browser();
  await login(b);
  assert.equal(b.get(AT).attrs['max-age'], b.get(RT).attrs['max-age']);
  assert.ok(Number(b.get(AT).attrs['max-age']) > 15 * 60);
});

test('I-T71_⑤ 액세스 토큰 쿠키 없이 로그아웃하면 쿠키만 지우고 그 사실을 남긴다', async () => {
  const r = await new Browser().go(`${web.url}/logout`, { method: 'POST', headers: { origin: web.url } });
  assert.equal(r.trail[0].status, 303);
  assert.equal(lastCall('EndSession'), undefined);
  assert.deepEqual(logs.map((l) => l.event), ['logout.without-session']);
});

test('I-T71_양식 전송이 Origin null이어도 Sec-Fetch-Site가 same-origin이면 받는다(no-referrer 화면)', async () => {
  const nul = (site) => ({ method: 'POST', headers: { origin: 'null', ...(site ? { 'sec-fetch-site': site } : {}), 'content-type': 'application/x-www-form-urlencoded' }, body: 'returnTo=/' });
  assert.equal((await new Browser().go(`${web.url}/login/kakao`, { ...nul('same-origin'), follow: false })).res.status, 303);
  assert.equal((await new Browser().go(`${web.url}/login/kakao`, { ...nul('cross-site'), follow: false })).res.status, 403);
  assert.equal((await new Browser().go(`${web.url}/login/kakao`, { ...nul(undefined), follow: false })).res.status, 403);
  // 다른 사이트에서 Sec-Fetch-Site만 같은 출처라고 해도 Origin이 다른 사이트면 거절한다
  const other = await new Browser().go(`${web.url}/login/kakao`, { method: 'POST', headers: { origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' }, follow: false });
  assert.equal(other.res.status, 403);
});

test('I-T54_고위험 재인증(양도·계좌 입력)은 요청만 함이고 판정이 UNKNOWN이면 본인확인 재통과를 요구한다', async () => {
  const b = new Browser();
  await login(b, 'naver');
  await b.go(`${web.url}/reauth/naver`, formPost(web.url, { returnTo: '/my/settings', purpose: 'transfer-request' }));
  assert.equal(lastCall('IssueReauthToken').operation, 'REAUTH_OPERATION_TRANSFER_REQUEST');
  const p = await pickup(b);
  assert.equal(p.res.status, 409);
  assert.equal(JSON.parse(p.text).type, 'https://peaket.example/problems/reauth-reverify-required');
  // 다른 민감 작업은 그대로 요청만 함 토큰을 받는다
  await reauth(b, 'naver');
  assert.equal(lastCall('IssueReauthToken').operation, 'REAUTH_OPERATION_ACCOUNT_WITHDRAW');
  assert.equal((await pickup(b)).res.status, 200);
});

test('I-T72_⑤ 제공자에서 취소한 재인증은 돌아갈 주소로 보내고 실패 종류만 준다', async () => {
  const b = new Browser();
  await login(b);
  const start = await b.go(`${web.url}/reauth/kakao`, { ...formPost(web.url, { returnTo: '/my/settings', purpose: 'session-end' }), follow: false });
  const state = new URL(start.res.headers.get('location')).searchParams.get('state');
  const r = await b.go(`${web.url}/login/callback/kakao?error=access_denied&state=${state}`);
  assert.equal(new URL(r.trail.at(-1).url).pathname, '/my/settings');
  assert.equal(JSON.parse((await pickup(b)).text).type, 'https://peaket.example/problems/reauth-failed');
  assert.deepEqual(failures().map((l) => [l.event, l.reason, l.code]), [['reauth.failed', 'provider_error', 'access_denied']]);
});

test('I-T71_③ state가 다른 콜백은 state 범주로, 제공자 오류는 provider_error로 남긴다', async () => {
  const b = new Browser();
  const cb = await stopAtCallback(b);
  const changed = new URL(cb);
  changed.searchParams.set('state', 'x');
  await b.go(changed.toString());
  const c = new Browser();
  const cb2 = await stopAtCallback(c);
  await c.go(`${web.url}/login/callback/kakao?error=access_denied&state=${cb2.searchParams.get('state')}`);
  assert.deepEqual(failures().map((l) => l.reason), ['state', 'provider_error']);
});

test('secrets-and-keys_앱 서버 비밀을 바꾸면 옛 비밀로 봉인한 진행 쿠키를 쿠키 수명 동안 읽는다', async () => {
  const b = new Browser();
  const cb = await stopAtCallback(b);
  const cookie = b.cookieHeader(web.url);
  const req = () => new Request(new URL(`${cb.pathname}${cb.search}`, web.url), { headers: { cookie } });
  const rotated = createSocialLogin({ ...config(web.url), secret: Buffer.alloc(32, 1), previousSecret: SECRET }, { log: () => {} });
  const forgot = createSocialLogin({ ...config(web.url), secret: Buffer.alloc(32, 1) }, { log: () => {} });
  try {
    toLoginScreen(await forgot.dispatch(req()));
    assert.equal((await rotated.dispatch(req())).headers.get('location'), '/');
  } finally {
    rotated.close();
    forgot.close();
  }
});

test('I-T20_웹앱서버는_공개키묶음주소(identity GET /internal/jwks/fan.json)에서팬공개키를읽는다', async () => {
  const jwks = await serve(() => new Response(JSON.stringify(identity.jwks), { headers: { 'content-type': 'application/jwk-set+json' } }));
  const { fanJwks: _drop, ...rest } = config(web.url);
  const remote = createSocialLogin({ ...rest, fanJwksUrl: `${jwks.url}/internal/jwks/fan.json` }, { log: (event, fields) => logs.push({ event, ...fields }) });
  try {
    const b = new Browser();
    await login(b);
    const r = await remote.dispatch(new Request(`${web.url}/logout`, { method: 'POST', headers: { origin: web.url, cookie: b.cookieHeader(web.url) } }));
    assert.equal(r.status, 303);
    assert.ok(identity.sessions.get(lastCall('EndSession').session_id).ended);
  } finally {
    remote.close();
    await jwks.close();
  }
});

// ---- 가입 때 계정 연결 제안(identity §2.1 '가입 때 연결 제안의 첫 구현', BUILD_ORDER BOT-040, I-T29·I-T30) ----

/** 카카오 계정을 먼저 만들고, 구글 로그인이 그 이메일로 연결 제안을 받게 한다 */
async function proposed(b) {
  await login(new Browser(), 'kakao');
  identity.mode.proposeFor = { email: 'fan@gmail.test', target: 'PROVIDER_KAKAO|4000001' };
  // 앞 시험이 만든 구글 계정과 겹치지 않게 처음 보는 구글 계정으로 한다
  const sub = op.users.google.sub;
  op.users.google.sub = 'g-' + Math.random().toString(36).slice(2);
  const r = await login(b, 'google', { returnTo: '/events/evt-1' });
  op.users.google.sub = sub;
  const at = new URL(r.trail.at(-1).url);
  return { r, at, id: at.searchParams.get('proposal') };
}

test('I-T29 같은 이메일 계정이 있으면 세션 쿠키 없이 연결 제안 쿠키만 주고 연결 화면(SCR-039)으로 보낸다 [ASVS v5.0.0-3.3.3] [ASVS v5.0.0-6.8.1]', async () => {
  const b = new Browser();
  const { at, id } = await proposed(b);
  assert.equal(at.pathname, '/login/link');
  assert.match(id, /^[A-Za-z0-9_-]{22}$/);
  assert.deepEqual(b.names(), [LINK]);
  const c = b.get(LINK).attrs;
  assert.equal(c.path, '/');
  assert.equal(c.samesite, 'Lax');
  assert.ok(c.httponly && c.secure);
  assert.equal(Number(c['max-age']), 600);
  // 묶음 값 원문은 주소에도 쿠키 원문에도 없다(봉인)
  const p = identity.proposals.get(id);
  assert.ok(!at.href.includes(p.binding) && !b.get(LINK).value.includes(p.binding));
  // 제안 조회는 쿠키가 있을 때만
  const view = await b.go(`${web.url}/v1/identity/link-proposals/${id}`);
  assert.equal(view.res.status, 200);
  assert.equal(view.res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(JSON.parse(view.text), { proposalId: id, existingProvider: 'kakao', newProvider: 'google', expiresAt: new Date(p.expiresAt).toISOString(), attemptsLeft: 3 });
  assert.equal(lastCall('GetLinkProposal').link_binding, p.binding);
  assert.equal((await fetch(`${web.url}/v1/identity/link-proposals/${id}`)).status, 404);
  assert.equal((await b.go(`${web.url}/v1/identity/link-proposals/${'B'.repeat(22)}`)).res.status, 404);
});

test('I-T30 연결 화면의 기존 제공자 로그인은 제안 ID와 쿠키의 묶음 값을 싣고, 연결되면 세션 쿠키를 주고 연결 성공 화면을 거쳐 처음 주소로 간다', async () => {
  const b = new Browser();
  const { id } = await proposed(b);
  const binding = identity.proposals.get(id).binding;
  const r = await login(b, 'kakao', { linkProposal: id, returnTo: '/ignored' });
  const req = lastCall('CreateSession');
  assert.equal(req.link_proposal_id, id);
  assert.equal(req.link_binding, binding);
  const to = new URL(r.trail.find((t) => t.url.includes('/login/link?linked')).url);
  assert.equal(to.searchParams.get('linked'), 'google');
  assert.equal(to.searchParams.get('next'), '/events/evt-1');
  assert.deepEqual(b.names(), [AT, RT]);
});

test('I-T30 다른 계정으로 로그인하면 세션 없이 남은 시도를 보이고, 세 번째에는 쿠키를 지우고 만료 화면이다', async () => {
  const b = new Browser();
  const { id } = await proposed(b);
  op.users.kakao.sub = '4000999';
  for (const left of [2, 1]) {
    const r = await login(b, 'kakao', { linkProposal: id });
    const at = new URL(r.trail.at(-1).url);
    assert.equal(at.pathname + at.search, `/login/link?proposal=${id}&mismatch=${left}`);
    assert.deepEqual(b.names(), [LINK]);
  }
  const last = await login(b, 'kakao', { linkProposal: id });
  assert.equal(new URL(last.trail.at(-1).url).search, '?link=expired');
  assert.deepEqual(b.names(), []);
});

test('I-T30 연결 제안 쿠키가 없거나 다른 제안이면 identity를 부르지 않고 만료 화면이다', async () => {
  const b = new Browser();
  const { id } = await proposed(b);
  const other = new Browser();
  identity.calls.length = 0;
  const r = await login(other, 'kakao', { linkProposal: id });
  assert.equal(new URL(r.trail.at(-1).url).search, '?link=expired');
  assert.equal(identity.calls.filter((c) => c.method === 'CreateSession').length, 0);
  assert.ok(logs.some((l) => l.event === 'link.expired' && l.reason === 'cookie'));
});

test('FR-048 새 계정 만들기는 같은 출처 POST만 받고, 새 계정 세션 쿠키와 가입 화면 주소를 주며 다시 누르면 404다 [ASVS v5.0.0-3.5.1]', async () => {
  const b = new Browser();
  const { id } = await proposed(b);
  const url = `${web.url}/v1/identity/link-proposals/${id}/separate-account`;
  const denied = await b.go(url, formPost('https://evil.test', {}));
  assert.equal(denied.res.status, 403);
  assert.equal(denied.res.headers.get('content-type'), 'application/problem+json');
  assert.deepEqual(JSON.parse(denied.text), { type: 'about:blank', title: 'Forbidden', status: 403 });
  const r = await b.go(url, formPost(web.url, {}));
  assert.equal(r.res.status, 201);
  assert.deepEqual(JSON.parse(r.text), { next: '/signup/consent?next=%2Fevents%2Fevt-1' });
  assert.deepEqual(b.names(), [AT, RT]);
  assert.equal(lastCall('SeparateAccount').link_proposal_id, id);
  assert.equal((await b.go(url, formPost(web.url, {}))).res.status, 404);
});

// ---- 리뷰 재현(2026-11-04) ----

test('I-T30 연결 화면에서 시작한 기존 제공자 로그인은 계정을 다시 고르게 한다(카카오 prompt=login, 구글 select_account)', async () => {
  const b = new Browser();
  const { id } = await proposed(b);
  op.users.kakao.sub = '4000999';
  await login(b, 'kakao', { linkProposal: id });
  assert.equal(op.lastAuthorize.kakao.prompt, 'login');
  // 연결 제안 없이 시작한 보통 로그인은 그대로 묻지 않는다
  await login(new Browser(), 'kakao');
  assert.equal(op.lastAuthorize.kakao.prompt, undefined);
});

test('I-T29 카카오는 ID 토큰에 이메일 검증 여부가 없어 사용자 정보로 읽는다(검증 안 됨이면 false)', async () => {
  await login(new Browser(), 'kakao');
  assert.equal(lastCall('CreateSession').email_verified, true);
  op.mode.kakaoUnverified = true;
  try {
    op.users.kakao.sub = '4000777';
    await login(new Browser(), 'kakao');
    assert.equal(lastCall('CreateSession').email_verified, false);
  } finally {
    op.mode.kakaoUnverified = false;
  }
});

test('카카오 사용자 정보가 실패해도 로그인은 되고 이메일 검증 여부만 false다(제안 없음), 연결 화면의 로그인은 사용자 정보를 부르지 않는다', async () => {
  op.mode.kakaoUserinfoFails = true;
  try {
    const b = new Browser();
    const r = await login(b, 'kakao');
    assert.ok(b.names().includes(AT), '세션 쿠키가 있다');
    assert.ok(!r.trail.at(-1).url.includes('/login/callback'), '콜백에서 멈추지 않고 돌아갈 주소로 갔다');
    const req = lastCall('CreateSession');
    assert.deepEqual([req.email, req.email_verified], [op.users.kakao.email, false]);
    assert.ok(logs.some((l) => l.event === 'login.userinfo-fallback'));
  } finally {
    op.mode.kakaoUserinfoFails = false;
  }
  const b2 = new Browser();
  const { id } = await proposed(b2);
  op.mode.kakaoUserinfoFails = true;
  try {
    const r = await login(b2, 'kakao', { linkProposal: id });
    assert.ok(r.trail.some((t) => t.url.includes('/login/link?linked=google')));
  } finally {
    op.mode.kakaoUserinfoFails = false;
  }
});

// ---- 계정 설정의 로그인 수단 추가(identity §2.1 '설정의 로그인 수단 연결·해제의 첫 구현', BUILD_ORDER BOT-041, I-T34) ----

/** 카카오로 로그인한 브라우저(팬 세션 쿠키가 있다) */
async function signedIn() {
  const b = new Browser();
  op.users.kakao.sub = `k-${Math.random().toString(36).slice(2)}`;
  await login(b, 'kakao');
  return b;
}
const addProvider = (b, provider, fields = {}, origin = web.url) => b.go(`${web.url}/link/${provider}`, formPost(origin, { returnTo: '/my/settings/providers', reauthToken: 'reauth.verified.kakao.x', ...fields }));

test('I-T34 로그인 수단 추가는 팬 세션·재인증 토큰을 받아 새 제공자 인증(계정 다시 고르기) 뒤 AddProvider를 부르고 돌아갈 주소에 결과를 싣는다', async () => {
  const b = await signedIn();
  const sid = identity.calls.filter((c) => c.method === 'CreateSession').length;
  op.users.google.sub = `g-${Math.random().toString(36).slice(2)}`;
  const r = await addProvider(b, 'google');
  assert.equal(op.lastAuthorize.google.prompt, 'select_account');
  const req = lastCall('AddProvider');
  assert.equal(req.reauth_token, 'reauth.verified.kakao.x');
  assert.equal(req.provider, 'PROVIDER_GOOGLE');
  assert.equal(req.provider_user_id, op.users.google.sub);
  assert.ok(req.session_id && req.account_id);
  // 새 로그인 세션을 만들지 않는다
  assert.equal(identity.calls.filter((c) => c.method === 'CreateSession').length, sid);
  assert.equal(new URL(r.trail.at(-1).url).pathname + new URL(r.trail.at(-1).url).search, '/my/settings/providers?loginMethod=linked');
  assert.ok(b.names().includes(AT) && !b.names().includes(OIDC));
});

test('로그인 수단 추가의 결과값(이미 이 계정·같은 종류·다른 계정·재인증 필요·실패)을 돌아갈 주소의 loginMethod로 넘긴다', async () => {
  const b = await signedIn();
  for (const [result, expected] of [
    ['ADD_PROVIDER_RESULT_ALREADY_LINKED', 'already-linked'],
    ['ADD_PROVIDER_RESULT_PROVIDER_TYPE_TAKEN', 'type-taken'],
    ['ADD_PROVIDER_RESULT_OTHER_ACCOUNT', 'other-account'],
    ['ADD_PROVIDER_RESULT_REAUTH_REQUIRED', 'reauth-required'],
  ]) {
    identity.mode.addResult = result;
    const r = await addProvider(b, 'google');
    assert.equal(new URL(r.trail.at(-1).url).searchParams.get('loginMethod'), expected, result);
  }
  identity.mode.addResult = null;
  identity.mode.addFails = true;
  const r = await addProvider(b, 'google');
  assert.equal(new URL(r.trail.at(-1).url).searchParams.get('loginMethod'), 'failed');
  assert.ok(logs.some((l) => l.event === 'link-add.failed'));
});

test('로그인 수단 추가는 다른 출처·팬 세션 없음·재인증 토큰 없음이면 시작하지 않는다 [ASVS v5.0.0-3.5.1]', async () => {
  const b = await signedIn();
  assert.equal((await addProvider(b, 'google', {}, 'https://evil.test')).res.status, 403);
  assert.equal((await addProvider(new Browser(), 'google')).res.status, 401);
  assert.equal((await addProvider(b, 'google', { reauthToken: '' })).res.status, 400);
  assert.equal((await addProvider(b, 'apple')).res.status, 404);
});

test('리뷰 재현: 로그인 수단 추가에서 제공자가 오류(취소)를 돌려주면 막다른 페이지가 아니라 설정 화면으로 loginMethod=failed다', async () => {
  const b = await signedIn();
  const start = await b.go(`${web.url}/link/google`, { ...formPost(web.url, { returnTo: '/my/settings/providers', reauthToken: 'reauth.verified.kakao.x' }), follow: false });
  const toOp = new URL(start.res.headers.get('location'));
  const state = toOp.searchParams.get('state');
  const back = await b.go(`${web.url}/login/callback/google?error=access_denied&state=${state}`, { follow: false });
  assert.equal(back.res.status, 303);
  assert.equal(back.res.headers.get('location'), '/my/settings/providers?loginMethod=failed');
  assert.ok(logs.some((l) => l.event === 'link-add.failed' && l.reason === 'provider_error'));
  assert.ok(!b.names().includes(OIDC));
});

test('I-T31 로그인 수단이 다른 계정의 것이고 병합 제안이 있으면 돌아갈 주소에 mergeProposal을 함께 싣는다(BOT-042)', async () => {
  const b = await signedIn();
  identity.mode.addResult = 'ADD_PROVIDER_RESULT_OTHER_ACCOUNT';
  identity.mode.mergeProposalId = 'M'.repeat(22);
  try {
    const r = await addProvider(b, 'google');
    const u = new URL(r.trail.at(-1).url);
    assert.equal(u.searchParams.get('loginMethod'), 'other-account');
    assert.equal(u.searchParams.get('mergeProposal'), 'M'.repeat(22));
    identity.mode.mergeProposalId = '';
    const r2 = await addProvider(b, 'google');
    assert.equal(new URL(r2.trail.at(-1).url).searchParams.get('mergeProposal'), null);
  } finally {
    identity.mode.mergeProposalId = undefined;
  }
});

// 공급자 호출 보호(docs/architecture.md §5 '소셜 로그인 공급자 HTTP', identity §10 ①~③, ADR-0180, BUILD_ORDER HOT-320)
/** 공급자 보호 값을 줄인 앱 하나를 띄운다. prepare는 콜백 직전까지 간다 */
async function guardedApp(providerGuard) {
  let guarded;
  const server = await serve((req) => guarded.dispatch(req));
  guarded = createSocialLogin(config(server.url), { log: (event, fields) => logs.push({ event, ...fields }), providerGuard });
  const start = (b, provider = 'kakao') => b.go(`${server.url}/login/${provider}`, { ...formPost(server.url, { returnTo: '/' }), follow: false });
  const prepare = async (provider = 'kakao') => {
    const b = new Browser();
    const s = await start(b, provider);
    assert.equal(s.res.status, 303, `${provider} 로그인 시작`);
    const back = await fetch(s.res.headers.get('location'), { redirect: 'manual' });
    const cb = new URL(back.headers.get('location'));
    return () => b.go(`${server.url}${cb.pathname}${cb.search}`, { follow: false });
  };
  const post = (path, fields) => guarded.dispatch(new Request(`${server.url}${path}`, formPost(server.url, fields)));
  return { start, prepare, post, close: async () => (guarded.close(), server.close()) };
}

/** 토큰 요청이 닿은 횟수를 세고, n번째가 닿을 때를 기다릴 수 있게 한다 */
function tokenArrivals() {
  const seen = [];
  let waiters = [];
  op.mode.onToken = (p) => {
    seen.push(p);
    const w = waiters;
    waiters = [];
    for (const f of w) f();
  };
  const reach = (n) =>
    new Promise((r) => {
      const check = () => (seen.length >= n ? r() : waiters.push(check));
      check();
    });
  return { count: () => seen.length, reach };
}

test('I-T71_공급자 토큰 교환이 시간 상한을 넘으면 같은 인가 코드로 다시 보내지 않고 진행 쿠키를 지워 로그인 화면에서 처음부터 다시 하게 한다', async () => {
  const g = await guardedApp({ timeoutMs: 100 });
  try {
    const go = await g.prepare();
    const arrivals = tokenArrivals();
    op.mode.tokenDelayMs = 400;
    const r = await go();
    const hop = toLoginScreen(r);
    assert.ok(failures().some((l) => l.reason === 'timeout'), JSON.stringify(failures()));
    assert.ok(hop.setCookie.some((c) => /Max-Age=0/.test(c)), '진행 쿠키를 지운다');
    // 늦은 응답이 끝날 때까지 기다려도 토큰 요청은 한 번뿐이다
    await new Promise((res) => setTimeout(res, 450));
    assert.equal(arrivals.count(), 1, '같은 인가 코드로 다시 보내지 않는다');
  } finally {
    op.mode.tokenDelayMs = 0;
    await g.close();
  }
});

test('I-T71_공급자가 토큰 교환에 429·403을 몰아 주면 그 공급자를 잠시 끊어 새 로그인을 시작부터 로그인 화면의 제공자 장애로 돌려보내고, 다른 공급자는 그대로다', async () => {
  const g = await guardedApp({ minCalls: 2, rejectRatio: 0.5, openMs: 60_000 });
  try {
    // 끊기기 전에 시작해 공급자에서 돌아오는 중인 로그인
    const inFlight = await g.prepare();
    op.mode.tokenStatus = 429;
    for (let i = 0; i < 2; i++) toLoginScreen(await (await g.prepare())(), {}, '거절 응답 자체는 로그인 실패');
    op.mode.tokenStatus = 0;
    // 돌아온 콜백은 '제공자 장애' 상태로 가고 진행 쿠키를 지운다(공급자를 부르지 않는다)
    const arrivals = tokenArrivals();
    const back = await inFlight();
    assert.ok(toLoginScreen(back, { error: 'down', provider: 'kakao' }).setCookie.some((c) => /Max-Age=0/.test(c)));
    assert.equal(arrivals.count(), 0, '끊긴 동안은 공급자를 부르지 않는다');
    // 새 로그인은 공급자로 보내기 전에 막는다
    const fresh = new Browser();
    toLoginScreen(await g.start(fresh), { error: 'down', provider: 'kakao' });
    assert.deepEqual(fresh.names(), [], '진행 쿠키를 주지 않는다');
    assert.ok(failures().filter((l) => l.reason === 'open' && l.provider === 'kakao').length >= 2);
    assert.equal((await (await g.prepare('google'))()).res.status, 303, '다른 공급자는 그대로 로그인된다');
  } finally {
    op.mode.tokenStatus = 0;
    await g.close();
  }
});

test('I-T71_없어도 되는 카카오 사용자 정보가 429로 거절되어도 서킷을 열지 않고 로그인은 이어진다', async () => {
  // 모든 호출을 센다면 두 번째 로그인 뒤 거절 비율이 2/6(발견 문서·공개키·토큰 교환 성공과 사용자 정보 거절)으로 기준 0.3을 넘는다
  const g = await guardedApp({ minCalls: 2, rejectRatio: 0.3, openMs: 60_000 });
  op.mode.kakaoUserinfoFails = 429;
  try {
    for (let i = 0; i < 3; i++) assert.equal((await (await g.prepare())()).res.status, 303, `로그인 ${i + 1}`);
    assert.ok(logs.filter((l) => l.event === 'login.userinfo-fallback').length >= 3);
    assert.equal((await g.start(new Browser())).res.status, 303, '카카오를 끊지 않았다');
  } finally {
    op.mode.kakaoUserinfoFails = false;
    await g.close();
  }
});

test('I-T71_공급자 동시 호출 상한을 넘으면 기다리지 않고 바로 로그인 화면의 에러 상태로 돌려보낸다', async () => {
  const g = await guardedApp({ maxConcurrent: 1 });
  try {
    const first = await g.prepare();
    const second = await g.prepare();
    const arrivals = tokenArrivals();
    op.mode.tokenDelayMs = 300;
    const slow = first();
    // 첫 로그인의 토큰 요청이 공급자에 닿을 때까지 기다린다(그동안 자리를 쥐고 있다)
    // 토큰 요청 전에 로그인이 끝나 버리면 끝없이 기다리지 않고 실패한다
    await Promise.race([arrivals.reach(1), slow.then((x) => assert.fail(`토큰 요청 없이 로그인이 끝났다: ${x.res.headers.get('location')}`))]);
    const r = await second();
    // 기다리지 않고 바로 '에러' 상태로 돌려보낸다(다시 누르면 처음부터)
    assert.ok(toLoginScreen(r).setCookie.some((c) => /Max-Age=0/.test(c)), '진행 쿠키를 지운다');
    assert.ok(failures().some((l) => l.reason === 'busy'));
    assert.equal(arrivals.count(), 1, '상한을 넘은 호출은 공급자에 보내지 않는다');
    assert.equal((await slow).res.status, 303, '먼저 온 로그인은 끝난다');
  } finally {
    op.mode.tokenDelayMs = 0;
    await g.close();
  }
});

test('I-T71_로그인 실패를 로그인 화면으로 돌려보낼 때 쿼리가 있는 돌아갈 주소도 그대로 한 번만 싣는다(ADR-0202 결정 4)', async () => {
  op.mode.wrongIss = true;
  try {
    const r = await login(new Browser(), 'kakao', { returnTo: '/events/0b8f?round=2&x=%ED%95%9C' });
    const hop = toLoginScreen(r, { next: '/events/0b8f?round=2&x=%ED%95%9C' });
    assert.equal(hop.location.split('next=').length, 2, 'next는 하나');
  } finally {
    op.mode.wrongIss = false;
  }
});

// 게이트웨이가 쓴 클라이언트 IP 하나를 CreateSession.client_ip로 싣는다(docs/features/identity.md §6 '출발지', BUILD_ORDER HOT-400, PRF-020이 넘긴 것).
// 콜백 요청에 x-forwarded-for를 달아 처리기에 바로 넣는다(브라우저 흉내는 리디렉션을 따라갈 때 머리를 버린다).
async function callbackWith(xff) {
  const b = new Browser();
  const cb = await stopAtCallback(b);
  const headers = { cookie: b.cookieHeader(web.url) };
  if (xff !== undefined) headers['x-forwarded-for'] = xff;
  const res = await app.dispatch(new Request(cb, { headers }));
  assert.equal(res.status, 303);
  return lastCall('CreateSession');
}

test('HOT-400 PRF-020 웹 로그인은 게이트웨이가 쓴 x-forwarded-for 한 값을 CreateSession.client_ip로 싣는다(identity §6 출발지)', async () => {
  assert.equal((await callbackWith('203.0.113.5')).client_ip, '203.0.113.5');
  assert.equal((await callbackWith('2001:db8::5')).client_ip, '2001:db8::5');
});

test('HOT-400 PRF-020 x-forwarded-for가 여러 값·IP가 아닌 값·없음이면 CreateSession.client_ip를 비운다(identity §6 출발지)', async () => {
  for (const xff of ['203.0.113.5, 198.51.100.7', '203.0.113.5,198.51.100.7', 'unknown', '', undefined]) {
    const req = await callbackWith(xff);
    assert.ok(req, `${xff}: CreateSession을 부르지 않았다`);
    assert.equal(req.client_ip, '', String(xff));
  }
});

/** 콜백 요청에 HTTP 요청 ID를 실어 CreateSession 호출을 돌려준다(IR-13③) */
async function callbackWithRequestId(id) {
  const b = new Browser();
  const cb = await stopAtCallback(b);
  const headers = { cookie: b.cookieHeader(web.url) };
  if (id !== undefined) headers['x-request-id'] = id;
  const res = await app.dispatch(new Request(cb, { headers }));
  assert.equal(res.status, 303);
  return identity.calls.filter((c) => c.method === 'CreateSession').at(-1);
}

test('IR-13③ HTTP x-request-id가 gRPC 메타데이터로 가고 없으면 새 요청 ID를 만든다', async () => {
  const withId = await callbackWithRequestId('http-request-IR13');
  assert.equal(withId.metadata['x-request-id'], 'http-request-IR13');
  const generated = await callbackWithRequestId(undefined);
  assert.match(String(generated.metadata['x-request-id']), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
});

// ---- 재인증의 받는 쪽 작업(I-T85 ①, identity §7.1 ①③, ADR-0293 결정 3) ----
// 값은 docs/security/authz-matrix.md §6 '받는 쪽 작업 op의 값' 표에서 옮겨 적는다(앱 서버의 REAUTH_PURPOSE_OPS를 가져오지 않는다).
const PURPOSE_OPS = [
  ['account-withdraw', 'ACCOUNT_WITHDRAW'],
  ['session-end', 'SESSION_END'],
  ['login-method-add', 'LOGIN_METHOD_ADD'],
  ['login-method-remove', 'LOGIN_METHOD_REMOVE'],
  ['account-merge', 'ACCOUNT_MERGE'],
  ['contact-change', 'CONTACT_CHANGE'],
  ['ticket-cancel', 'TICKET_CANCEL'],
  ['ticket-cancel-refund-account', 'TICKET_CANCEL_REFUND_ACCOUNT'],
  ['device-key-issue', 'DEVICE_KEY_ISSUE'],
  ['ticket-return', 'TICKET_RETURN'],
  ['transfer-request', 'TRANSFER_REQUEST'],
  ['refund-account', 'REFUND_ACCOUNT'],
  ['compensation-account', 'COMPENSATION_ACCOUNT'],
  ['shop-cancel-refund-account', 'SHOP_CANCEL_REFUND_ACCOUNT'],
];
const reauthStart = (b, fields) => b.go(`${web.url}/reauth/kakao`, { ...formPost(web.url, { returnTo: '/my/settings', ...fields }), follow: false });

test('I-T85 ①-1 표의 purpose 열넷은 303으로 제공자에 가고, 콜백이 부른 IssueReauthToken의 operation이 그 작업이며 옛 칸 purpose는 채우지 않는다', async () => {
  assert.equal(PURPOSE_OPS.length, 14);
  const b = new Browser();
  await login(b);
  for (const [purpose, opName] of PURPOSE_OPS) {
    const start = await reauthStart(b, { purpose });
    assert.equal(start.res.status, 303, purpose);
    assert.equal(new URL(start.res.headers.get('location')).origin, new URL(op.issuer('kakao')).origin, `${purpose}: 제공자로`);
    assert.ok(b.get(OIDC), `${purpose}: 진행 쿠키`);
    const before = identity.calls.filter((c) => c.method === 'IssueReauthToken').length;
    const r = await b.go(start.res.headers.get('location'));
    assert.equal(new URL(r.trail.at(-1).url).pathname, '/my/settings', purpose);
    const calls = identity.calls.filter((c) => c.method === 'IssueReauthToken');
    assert.equal(calls.length, before + 1, `${purpose}: identity를 한 번 부른다`);
    const req = calls.at(-1).request;
    assert.equal(req.operation, `REAUTH_OPERATION_${opName}`, purpose);
    assert.ok(req.purpose === undefined || req.purpose === 'REAUTH_PURPOSE_UNSPECIFIED' || req.purpose === 0, `${purpose}: 옛 칸 purpose를 채우지 않는다(${req.purpose})`);
    assert.equal((await pickup(b)).res.status, 200, purpose);
  }
});

test('I-T85 ①-2 표에 없는 purpose(빈 값·칸 없음·high-risk·대문자 op 이름·모르는 값)는 400이고 제공자로 가지 않으며 진행 쿠키가 없다', async () => {
  const b = new Browser();
  await login(b);
  const authorizeBefore = JSON.stringify(op.lastAuthorize);
  for (const [what, fields] of [
    ['빈 값', { purpose: '' }],
    ['칸 없음', {}],
    ['high-risk', { purpose: 'high-risk' }],
    ['ACCOUNT_WITHDRAW', { purpose: 'ACCOUNT_WITHDRAW' }],
    ['withdraw', { purpose: 'withdraw' }],
    ['Account-Withdraw', { purpose: 'Account-Withdraw' }],
    ['account_withdraw', { purpose: 'account_withdraw' }],
    [' account-withdraw', { purpose: ' account-withdraw' }],
    ['sensitive', { purpose: 'sensitive' }],
  ]) {
    const r = await reauthStart(b, fields);
    assert.equal(r.res.status, 400, what);
    assert.equal(r.res.headers.get('location'), null, `${what}: Location 없음`);
    assert.ok(!r.res.headers.getSetCookie().some((c) => c.startsWith(`${OIDC}=`)), `${what}: 진행 쿠키를 만들지 않는다`);
    assert.equal(b.get(OIDC), undefined, what);
  }
  assert.equal(JSON.stringify(op.lastAuthorize), authorizeBefore, '제공자 인가 화면에 가지 않았다');
  assert.equal(lastCall('IssueReauthToken'), undefined);
});

test("I-T85 ①-3 받는 쪽 작업이 없는 옛 진행 쿠키로 콜백하면 제공자 토큰 교환도 identity 호출도 없이 재인증 결과가 '그 밖의 실패'다", async () => {
  const b = new Browser();
  await login(b);
  const start = await reauthStart(b, { purpose: 'session-end' });
  assert.equal(start.res.status, 303);
  // 앱 서버 키로 진행 쿠키를 열어 받는 쪽 작업을 빼고 다시 봉인한다(배포 전에 만든 쿠키 모양)
  const keys = deriveLoginKeys(SECRET);
  const c = b.get(OIDC);
  const prog = unseal([keys.progress], OIDC, c.value, Date.now());
  assert.ok(prog && prog.purpose === 'reauth', '진행 쿠키를 열었다');
  const old = { ...prog };
  delete old.reauthOp;
  c.value = seal(keys.progress, OIDC, old, Date.now() + 5 * 60_000);
  const back = await fetch(start.res.headers.get('location'), { redirect: 'manual' });
  let tokenExchanges = 0;
  op.mode.onToken = () => void tokenExchanges++;
  const r = await b.go(back.headers.get('location'));
  assert.equal(new URL(r.trail.at(-1).url).pathname, '/my/settings');
  assert.equal(tokenExchanges, 0, '제공자 인가 코드를 바꾸지 않는다');
  assert.equal(lastCall('IssueReauthToken'), undefined, 'identity를 부르지 않는다');
  const p = await pickup(b);
  assert.equal(JSON.parse(p.text).type, 'https://peaket.example/problems/reauth-failed');
});

// ---- 리뷰 반영(BAT-408 리뷰 RV-01·RV-05, 2026-11-19) ----

test("I-T85 ①-4 배포 전 진행 쿠키의 실제 모양(reauthPurpose 'sensitive'·'high-risk', reauthOp 없음)도 옛 칸으로 작업을 대신하지 않고 '그 밖의 실패'다 (RV-01)", async () => {
  // 2026-11-18 앞 앱 서버는 진행 쿠키에 reauthPurpose('sensitive'·'high-risk')를 봉인했다. 그 칸을 작업으로 바꿔 쓰지 않는다(ADR-0293 결정 3)
  for (const reauthPurpose of ['sensitive', 'high-risk']) {
    const b = new Browser();
    await login(b);
    identity.calls.length = 0;
    const start = await reauthStart(b, { purpose: 'session-end' });
    assert.equal(start.res.status, 303, reauthPurpose);
    const keys = deriveLoginKeys(SECRET);
    const c = b.get(OIDC);
    const prog = unseal([keys.progress], OIDC, c.value, Date.now());
    assert.ok(prog && prog.purpose === 'reauth', `${reauthPurpose}: 진행 쿠키를 열었다`);
    const old = { ...prog, reauthPurpose };
    delete old.reauthOp;
    c.value = seal(keys.progress, OIDC, old, Date.now() + 5 * 60_000);
    const back = await fetch(start.res.headers.get('location'), { redirect: 'manual' });
    let tokenExchanges = 0;
    op.mode.onToken = () => void tokenExchanges++;
    const r = await b.go(back.headers.get('location'));
    op.mode.onToken = null;
    assert.equal(new URL(r.trail.at(-1).url).pathname, '/my/settings', reauthPurpose);
    assert.equal(tokenExchanges, 0, `${reauthPurpose}: 제공자 인가 코드를 바꾸지 않는다`);
    assert.equal(lastCall('IssueReauthToken'), undefined, `${reauthPurpose}: identity를 부르지 않는다`);
    assert.equal(JSON.parse((await pickup(b)).text).type, 'https://peaket.example/problems/reauth-failed', reauthPurpose);
  }
});

test('I-T85 ①-5 객체 원형의 이름(constructor·__proto__·toString·hasOwnProperty·valueOf)인 purpose도 400이고 진행 쿠키가 없다 (RV-05)', async () => {
  const b = new Browser();
  await login(b);
  const authorizeBefore = JSON.stringify(op.lastAuthorize);
  for (const purpose of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'isPrototypeOf']) {
    const r = await reauthStart(b, { purpose });
    assert.equal(r.res.status, 400, purpose);
    assert.equal(r.res.headers.get('location'), null, `${purpose}: Location 없음`);
    assert.ok(!r.res.headers.getSetCookie().some((c) => c.startsWith(`${OIDC}=`)), `${purpose}: 진행 쿠키를 만들지 않는다`);
    assert.equal(b.get(OIDC), undefined, purpose);
  }
  assert.equal(JSON.stringify(op.lastAuthorize), authorizeBefore, '제공자 인가 화면에 가지 않았다');
  assert.equal(lastCall('IssueReauthToken'), undefined);
});

test('I-T71_⑩ FR-001 세 제공자 로그인은 제공자가 받는 권한만 요청한다', async () => {
  const asked = {};
  const refused = {};
  for (const p of ['kakao', 'naver', 'google']) {
    delete op.lastAuthorize[p];
    const back = await stopAtCallback(new Browser(), p);
    asked[p] = op.lastAuthorize[p]?.scope;
    refused[p] = back.searchParams.get('error');
  }
  // 기대값은 제공자 규격의 글자다. 제품 코드의 상수를 가져와 견주지 않는다
  assert.deepEqual(asked, { kakao: 'openid account_email', naver: 'openid', google: 'openid email' });
  assert.deepEqual(refused, { kakao: null, naver: null, google: null });
});

test('I-T71_⑪ [ASVS v5.0.0-10.2.3] 모의 제공자는 받지 않는 권한을 invalid_scope로 거절한다', async () => {
  const verifier = 'v'.repeat(43);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const redirect = `${web.url}/callback`;
  const authorize = async (p, scope) => {
    const q = new URLSearchParams({ client_id: CLIENT[p].id, response_type: 'code', redirect_uri: redirect, state: 'state-11', code_challenge: challenge, code_challenge_method: 'S256' });
    if (scope !== undefined) q.set('scope', scope);
    const r = await fetch(`${op.issuer(p)}/authorize?${q}`, { redirect: 'manual' });
    assert.equal(r.status, 302, `${p}: ${scope}`);
    assert.equal(op.lastAuthorize[p].scope, scope, '거절한 요청도 기록한다');
    const back = new URL(r.headers.get('location'));
    assert.equal(back.origin + back.pathname, redirect);
    return Object.fromEntries(back.searchParams);
  };

  for (const [p, scope] of [
    ['naver', 'openid email'],
    ['kakao', 'openid email'],
    ['google', 'openid account_email'],
    ['naver', 'profile'],
    ['kakao', 'account_email'],
    ['google', 'email'],
    ['google', ''],
    ['google', undefined],
  ]) {
    // 정확히 이 두 칸뿐이라 code가 없다
    assert.deepEqual(await authorize(p, scope), { error: 'invalid_scope', state: 'state-11' }, `${p}: ${scope}`);
  }

  for (const [p, scope] of [
    ['kakao', 'openid account_email'],
    ['kakao', 'openid'],
    ['naver', 'openid'],
    ['naver', 'openid profile'],
    ['google', 'openid email'],
    ['google', 'openid email profile'],
  ]) {
    const { code, ...rest } = await authorize(p, scope);
    assert.deepEqual(rest, { state: 'state-11' }, `${p}: ${scope}`);
    assert.match(code, /^[A-Za-z0-9_-]{32}$/, `${p}: ${scope}`);
    const token = await fetch(`${op.issuer(p)}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: CLIENT[p].id, client_secret: CLIENT[p].secret, code, redirect_uri: redirect, code_verifier: verifier }) });
    assert.equal(token.status, 200, `${p}: ${scope}`);
    assert.equal((await token.json()).scope, scope, '토큰 응답은 요청한 권한을 돌려준다');
  }

  const supported = async (p) => (await (await fetch(`${op.issuer(p)}/.well-known/openid-configuration`)).json()).scopes_supported;
  assert.equal(await supported('kakao'), undefined);
  assert.deepEqual(await supported('naver'), ['openid', 'profile']);
  assert.deepEqual(await supported('google'), ['openid', 'email', 'profile']);
});
