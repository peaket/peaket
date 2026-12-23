// 파트너 proxy의 화면별 CSP(docs/frontend.md §5.14.1, ADR-0507 결정 5, 계획 WI-04·WI-05). 실제 proxy를 실제 NextRequest로 부른다.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { afterEach, test } from 'node:test';

register('./src/shared/lib/test-ts-resolve.mjs', import.meta.url);
const { NextRequest } = await import('next/server.js');
const { proxy } = await import('./proxy.ts');

const NODE_ENV = process.env.NODE_ENV;
afterEach(() => {
  if (NODE_ENV === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = NODE_ENV;
});

const ID = '0190f3a1-7c2e-7a00-8000-000000000001';
const WITH_POSTCODE = ['/events/new', `/events/${ID}/edit`];
/** 마지막 여섯은 두 화면과 앞이나 끝만 같은 주소다 */
const OTHERS = [
  ...['/events', `/events/${ID}`, `/events/${ID}/seatmap`, `/events/${ID}/policy`, `/events/${ID}/sale-review`, `/events/${ID}/live`, '/products', '/products/new', '/settings/seller'],
  ...['/products/p1/edit', '/events/new/x', '/events/newest', `/events/${ID}/edit/x`, `/x/events/${ID}/edit`, '/events/edit'],
];

/** 로그인한 요청의 응답(운영과 같은 막는 모드) */
function open(path) {
  process.env.NODE_ENV = 'production';
  return proxy(new NextRequest(`https://partner.peaket.example${path}`, { headers: { cookie: '__Secure-peaket_partner_at=t' } }));
}
/** 지시문 이름 → 값 목록. nonce는 요청마다 달라 같은 글자로 바꾼다 */
function directives(path) {
  const csp = open(path).headers.get('content-security-policy');
  assert.ok(csp, `${path}: CSP가 없다`);
  return Object.fromEntries(csp.replace(/'nonce-[^']+'/g, "'nonce-N'").split(';').map((d) => d.trim().split(/\s+/)).map(([name, ...v]) => [name, v]));
}

test('WI-05 ① 공연 등록·등록 정보 고치기 화면만 우편번호 검색의 스크립트와 프레임을 받는다', () => {
  for (const path of WITH_POSTCODE) {
    const d = directives(path);
    assert.ok(d['script-src'].includes('https://t1.kakaocdn.net'), `${path} script-src: ${d['script-src']}`);
    assert.deepEqual(d['frame-src'], ['https://postcode.map.kakao.com'], path);
  }
});

test('WI-05 ② 다른 파트너 화면의 CSP는 그대로이고, 두 화면도 두 지시문 말고는 같다', () => {
  const base = directives('/events');
  assert.deepEqual(base['script-src'], ["'nonce-N'", "'strict-dynamic'"]);
  assert.deepEqual(base['frame-src'], ["'none'"]);
  for (const path of OTHERS) assert.deepEqual(directives(path), base, path);
  for (const path of WITH_POSTCODE) assert.deepEqual({ ...directives(path), 'script-src': base['script-src'], 'frame-src': base['frame-src'] }, base, path);
});

test('WI-05 ⑮ 로그인 화면에는 우편번호 검색 출처가 없고, 두 화면에는 로그인 화면의 사람 확인 출처가 없다', () => {
  assert.doesNotMatch(open('/login').headers.get('content-security-policy'), /kakao/);
  for (const path of WITH_POSTCODE) assert.doesNotMatch(open(path).headers.get('content-security-policy'), /challenges\.cloudflare\.com/, path);
});

test('WI-04 ③ 주소 검색을 여는 화면도 COOP는 same-origin 그대로다', () => {
  for (const path of WITH_POSTCODE) assert.equal(open(path).headers.get('cross-origin-opener-policy'), 'same-origin', path);
});
