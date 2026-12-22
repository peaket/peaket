// 사람 확인의 외부 출처는 로그인 화면의 CSP에만 있다(ADR-0519 결정 4, docs/frontend.md §5.14.1, SCR-020, FR-021).
// 계획 FEAT-partner-account-security-2026-12-23 AS-10. 파트너 proxy를 실제 요청으로 불러 응답과 요청 머리를 본다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const { NextRequest } = await import('next/server.js');
const { proxy } = await import('../../../proxy.ts');

const CLOUDFLARE = 'https://challenges.cloudflare.com';
/** 지금 파트너 화면의 CSP 그대로(요청마다 다른 nonce만 {n}으로 적는다) */
const PARTNER_CSP =
  "default-src 'self'; script-src 'nonce-{n}' 'strict-dynamic'; style-src 'self' 'nonce-{n}'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob: https://img.peaket.example; font-src 'self'; " +
  "connect-src 'self' https://partner-api.peaket.example; worker-src 'self'; manifest-src 'self'; frame-src 'none'; form-action 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; report-to csp";
const LOGIN_CSP = PARTNER_CSP.replace("'strict-dynamic'", `'strict-dynamic' ${CLOUDFLARE}`).replace("frame-src 'none'", `frame-src ${CLOUDFLARE}`);

function cspOf(t, path, { signedIn = true, env = 'production' } = {}) {
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = env;
  t.after(() => (before === undefined ? delete process.env.NODE_ENV : (process.env.NODE_ENV = before)));
  const res = proxy(new NextRequest(`http://localhost${path}`, signedIn ? { headers: { cookie: '__Secure-peaket_partner_at=test-session' } } : {}));
  const value = env === 'production' ? res.headers.get('content-security-policy') : res.headers.get('content-security-policy-report-only').split(', ')[0];
  const plain = (csp) => csp?.replaceAll(/'nonce-[A-Za-z0-9+/=]{24}'/g, "'nonce-{n}'");
  return { res, csp: plain(value), forNext: plain(res.headers.get('x-middleware-request-content-security-policy')) };
}

for (const [n, path, o] of [['①', '/login', { signedIn: false }], ['②', '/login?next=%2Fsettings%2Faccount', { signedIn: false }], ['③', '/login', { signedIn: true }], ['④', '/login', { signedIn: false, env: 'development' }]]) {
  test(`AS-10 ${n} [ASVS v5.0.0-3.4.3] ${path}(${o.env ?? 'production'}, 세션 ${o.signedIn ? '있음' : '없음'})의 CSP는 사람 확인의 스크립트·프레임 출처만 더 연다`, (t) => {
    const { csp, forNext, res } = cspOf(t, path, o);
    assert.equal(res.status, 200);
    assert.equal(csp, LOGIN_CSP);
    // Next가 nonce를 읽는 요청 머리도 같은 정책이다
    assert.equal(forNext, LOGIN_CSP);
  });
}

for (const [n, path, signedIn] of [
  ['⑤', '/unlock', false],
  ['⑥', '/invite', false],
  ['⑦', '/', true],
  ['⑧', '/events', true],
  ['⑨', '/settings/account', true],
  ['⑩', '/settings/team', true],
  ['⑪', '/login-help', true],
  ['⑫', '/events?next=/login', true],
]) {
  test(`AS-10 ${n} [ASVS v5.0.0-3.4.3] ${path}의 CSP는 그대로다`, (t) => {
    assert.equal(cspOf(t, path, { signedIn }).csp, PARTNER_CSP);
    assert.equal(cspOf(t, path, { signedIn, env: 'development' }).csp, PARTNER_CSP);
  });
}

test('AS-10 ⑬ 로그인으로 보내는 답에도 외부 출처가 없다', (t) => {
  const { res, csp } = cspOf(t, '/events', { signedIn: false });
  assert.equal(new URL(res.headers.get('location')).pathname, '/login');
  assert.equal(csp, PARTNER_CSP);
});

test('AS-09 ⑪ 파트너 이미지 빌드가 공개 사이트 키를 빌드 인자로 받아 빌드 환경에 넣는다', () => {
  const build = readFileSync(new URL('../../../Dockerfile', import.meta.url), 'utf8').split(/^FROM /m)[1];
  const at = build.search(/pnpm --filter @peaket\/partner\.\.\. build/);
  const before = build.slice(0, at);
  assert.match(before, /^ARG NEXT_PUBLIC_PEAKET_TURNSTILE_SITEKEY(=\s*)?$/m, '기본값 없이 빌드 인자로 받지 않는다');
  assert.match(before, /NEXT_PUBLIC_PEAKET_TURNSTILE_SITEKEY=\$\{?NEXT_PUBLIC_PEAKET_TURNSTILE_SITEKEY/);
});
