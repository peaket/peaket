// 모의 OIDC 제공자의 로컬 클러스터 옵션(바인딩 주소·내부/공개 주소 분리·경로 접두사·시드 사용자)과 기본 동작을 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mockOptionsFromEnv, startMockOP, userFromCookie } from './mock-oidc.mjs';

test('MOCK-OIDC ① 환경 값에서 호스트·주소·경로·사용자를 읽고 모르는 칸은 기본값으로 둔다', () => {
  assert.deepEqual(mockOptionsFromEnv({}), { host: '127.0.0.1', pathPrefix: '' });
  const o = mockOptionsFromEnv({
    PEAKET_MOCK_OIDC_HOST: '0.0.0.0',
    PEAKET_MOCK_OIDC_INTERNAL_BASE: 'http://mock-oidc.web.svc.cluster.local:18900/',
    PEAKET_MOCK_OIDC_PUBLIC_BASE: 'https://www.peaket.example:18441/mock-oidc/',
    PEAKET_MOCK_OIDC_PATH_PREFIX: '/mock-oidc/',
    PEAKET_MOCK_OIDC_USERS: JSON.stringify({ kakao: { sub: 'demo-kakao-jimin', email: 'jimin@example.test' } }),
  });
  assert.deepEqual(o, {
    host: '0.0.0.0',
    internalBase: 'http://mock-oidc.web.svc.cluster.local:18900',
    publicBase: 'https://www.peaket.example:18441/mock-oidc',
    pathPrefix: '/mock-oidc',
    users: { kakao: { sub: 'demo-kakao-jimin', email: 'jimin@example.test' } },
  });
  assert.throws(() => mockOptionsFromEnv({ PEAKET_MOCK_OIDC_USERS: '[]' }), /객체/);
  assert.throws(() => mockOptionsFromEnv({ PEAKET_MOCK_OIDC_USERS: JSON.stringify({ kakao: { sub: '' } }) }), /sub/);
});

test('MOCK-OIDC ② 내부 발급자·공개 인가 주소·경로 접두사·시드 사용자를 쓴다', async () => {
  const internal = 'http://mock-oidc.web.svc.cluster.local:18900';
  const publicBase = 'https://www.peaket.example:18441/mock-oidc';
  const op = await startMockOP(0, {
    internalBase: internal,
    publicBase,
    pathPrefix: '/mock-oidc',
    users: { kakao: { sub: 'demo-kakao-jimin', email: 'jimin@example.test' } },
  });
  try {
    const docUrl = `${op.url}/mock-oidc/kakao/.well-known/openid-configuration`;
    const res = await fetch(docUrl);
    assert.equal(res.status, 200);
    const doc = await res.json();
    assert.equal(doc.issuer, `${internal}/kakao`);
    assert.equal(doc.authorization_endpoint, `${publicBase}/kakao/authorize`);
    assert.equal(doc.token_endpoint, `${internal}/kakao/token`);
    assert.equal(doc.jwks_uri, `${internal}/kakao/jwks`);
    assert.equal(doc.userinfo_endpoint, `${internal}/kakao/userinfo`);
    assert.deepEqual(op.users.kakao, { sub: 'demo-kakao-jimin', email: 'jimin@example.test' });
    assert.equal(op.users.google.sub, '1100223344', '적지 않은 제공자 사용자는 기본값이다');
    // 공개 경로 접두사로 들어온 인가 요청도 처리한다
    const authorize = new URL(`${op.url}/mock-oidc/kakao/authorize`);
    authorize.searchParams.set('client_id', 'peaket-kakao-client');
    authorize.searchParams.set('redirect_uri', 'https://www.peaket.example:18441/login/callback/kakao');
    authorize.searchParams.set('response_type', 'code');
    authorize.searchParams.set('scope', 'openid account_email');
    authorize.searchParams.set('state', 's1');
    authorize.searchParams.set('nonce', 'n1');
    authorize.searchParams.set('code_challenge', 'abc');
    authorize.searchParams.set('code_challenge_method', 'S256');
    const auth = await fetch(authorize, { redirect: 'manual' });
    assert.equal(auth.status, 302);
    const loc = new URL(auth.headers.get('location'), 'https://www.peaket.example:18441');
    assert.equal(`${loc.origin}${loc.pathname}`, 'https://www.peaket.example:18441/login/callback/kakao');
    assert.equal(loc.searchParams.get('state'), 's1');
    assert.ok(loc.searchParams.get('code'));
  } finally {
    await op.close();
  }
});

test('MOCK-OIDC ③ 쿠키로 정한 사람으로 로그인하고, 꼴이 틀리면 기본 사용자를 쓴다(LCH-150)', () => {
  const user = { sub: 'flow-video-1', email: 'flow-video-1@example.test' };
  const cookie = `a=b; mock-oidc-kakao=${encodeURIComponent(JSON.stringify(user))}`;
  assert.deepEqual(userFromCookie(cookie, 'kakao'), user);
  assert.equal(userFromCookie(cookie, 'google'), undefined, '다른 제공자의 것은 쓰지 않는다');
  assert.equal(userFromCookie('mock-oidc-kakao=%7Bbroken', 'kakao'), undefined);
  assert.equal(userFromCookie(`mock-oidc-kakao=${encodeURIComponent(JSON.stringify({ sub: '' }))}`, 'kakao'), undefined);
  assert.equal(userFromCookie(null, 'kakao'), undefined);
});
