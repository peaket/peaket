// 고른 언어를 기억하는 쿠키의 속성(ADR-0461 결정 2, ASVS v5.0.0-3.3.1).
// 이름 앞머리 `__Host-`는 Secure·Path=/·Domain 없음이 모두 맞아야 브라우저가 받는다. 하나라도 어긋나면 브라우저가 쿠키를 버려
// 고른 언어가 기억되지 않고, Domain이 붙으면 다른 하위 도메인이 값을 덮어쓸 수 있다.
// 서버 쪽은 proxy를 실제 NextRequest로 불러 Set-Cookie를 읽는다. Next.js 패키지는 ESM 하위 경로에 확장자가 없어 'next/server'만 'next/server.js'로 잇는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({ resolve: (spec, ctx, next) => next(spec === 'next/server' ? 'next/server.js' : spec, ctx) });
const { NextRequest } = await import('next/server.js');
const { proxy } = await import('../../../proxy.ts');

/** 정본 값(ADR-0461 결정 2): 이름과 보관 180일 */
const NAME = '__Host-peaket_locale';
const MAX_AGE = String(180 * 24 * 60 * 60);

/** Set-Cookie 한 줄 → { name, value, attrs: { 소문자 속성 이름: 값 } } */
function parseSetCookie(line) {
  const [pair, ...rest] = line.split(';').map((s) => s.trim());
  const eq = pair.indexOf('=');
  const attrs = Object.fromEntries(
    rest.map((a) => {
      const i = a.indexOf('=');
      return i < 0 ? [a.toLowerCase(), true] : [a.slice(0, i).toLowerCase(), a.slice(i + 1)];
    }),
  );
  return { name: pair.slice(0, eq), value: pair.slice(eq + 1), attrs };
}

const call = (url, headers) => proxy(new NextRequest(url, { headers }));

test('[ASVS v5.0.0-3.3.1] NFR-024 L10N-COOKIE ① 한국어로 되돌리면 __Host- 쿠키를 Secure·Path=/·SameSite=Lax·Domain 없이 180일 적는다', async () => {
  const res = await call('https://www.peaket.example/shop?lang=ko&q=1', { 'accept-language': 'en-US', cookie: `${NAME}=en`, 'cloudfront-viewer-country': 'US' });
  assert.equal(res.status, 307);
  assert.equal(new URL(res.headers.get('location')).pathname + new URL(res.headers.get('location')).search, '/shop?q=1');
  assert.equal(res.headers.get('cache-control'), 'private, no-store', '사람마다 다른 이동은 저장하지 않는다');
  const lines = res.headers.getSetCookie();
  assert.equal(lines.length, 1);
  const c = parseSetCookie(lines[0]);
  assert.deepEqual([c.name, c.value], [NAME, 'ko']);
  assert.equal(c.attrs.secure, true);
  assert.equal(c.attrs.path, '/');
  assert.equal(String(c.attrs.samesite).toLowerCase(), 'lax');
  assert.equal(c.attrs['max-age'], MAX_AGE);
  assert.equal('domain' in c.attrs, false, '__Host- 쿠키에는 Domain이 없어야 한다');
  assert.equal('httponly' in c.attrs, false, '언어 화면이 document.cookie로 같은 이름을 적으므로 HttpOnly로 막지 않는다');
});

test('NFR-024 L10N-COOKIE ② 나라나 쿠키로 옮길 때는 쿠키를 새로 적지 않고, 옮기지 않는 응답에도 언어 쿠키를 싣지 않는다', async () => {
  const moved = await call('https://www.peaket.example/shop', { 'accept-language': 'ja-JP', 'cloudfront-viewer-country': 'JP' });
  assert.equal(moved.status, 307);
  assert.equal(new URL(moved.headers.get('location')).pathname, '/ja/shop');
  assert.deepEqual(moved.headers.getSetCookie(), []);
  const stay = await call('https://www.peaket.example/shop', { 'accept-language': 'ko-KR', 'cloudfront-viewer-country': 'KR' });
  assert.notEqual(stay.status, 307);
  assert.deepEqual(stay.headers.getSetCookie().filter((l) => l.startsWith(`${NAME}=`)), [], '캐시 화면 응답에는 쿠키를 싣지 않는다');
});

test('[ASVS v5.0.0-3.3.1] NFR-024 L10N-COOKIE ③ 언어 화면이 적는 쿠키도 같은 이름·속성이다(Domain 없음)', () => {
  // 화면 쪽은 브라우저 효과(document.cookie)라 원문에서 적는 줄을 찾는다. 이름·기간은 위 정본 값과 같은 상수를 써야 한다
  const src = readFileSync(new URL('./jsx/provider.tsx', import.meta.url), 'utf8');
  const writes = [...src.matchAll(/document\.cookie\s*=\s*`([^`]*)`/g)].map((m) => m[1]);
  assert.equal(writes.length, 1);
  const parts = writes[0].split(';').map((s) => s.trim());
  assert.equal(parts[0], '${LOCALE_COOKIE}=${locale}');
  assert.deepEqual(parts.slice(1).map((p) => p.split('=')[0].toLowerCase()).sort(), ['max-age', 'path', 'samesite', 'secure']);
  assert.ok(parts.includes('Path=/') && parts.includes('SameSite=Lax') && parts.includes('Secure') && parts.includes('Max-Age=${LOCALE_COOKIE_MAX_AGE}'), writes[0]);
});
