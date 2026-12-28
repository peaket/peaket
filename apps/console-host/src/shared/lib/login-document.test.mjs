// 세션이 끝난 화면의 주소를 로그인 주소의 next로 싣고, 로그인한 뒤 돌려보낼 곳을 가리는 규칙(SCR-028 '다시 로그인하면 보던 화면으로 돌아갑니다').
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { afterEach, test } from 'node:test';

register('../api/live/live.test.resolve.mjs', import.meta.url);
const { loginHref, returnPlaceOf } = await import('./login-document.ts');

const at = (pathname, search = '') => (globalThis.window = { location: { origin: 'https://console.example', pathname, search } });
afterEach(() => delete globalThis.window);

test('SCR-028 보던 화면과 고른 회차를 next로 싣고, 그 값으로 같은 화면에 돌아간다', () => {
  at('/audit', '?event=e1&tab=replay');
  const href = loginHref('expired');
  const query = new URL(href, 'https://console.example').searchParams;
  assert.equal(query.get('notice'), 'expired');
  assert.deepEqual(returnPlaceOf(query.get('next')), { path: '/audit?event=e1&tab=replay', name: '감사·리플레이' });
});

test('SCR-028 찾던 글과 모르는 값은 로그인 주소에 싣지 않는다', () => {
  at('/partners', '?q=hong%40example.com&reason=비밀&event=e1');
  assert.equal(loginHref(), `/login?next=${encodeURIComponent('/partners?event=e1')}`);
  at('/partners', '?event=홍길동 010-1234-5678');
  assert.equal(loginHref(), `/login?next=${encodeURIComponent('/partners')}`);
});

test('SCR-028 로그인 화면과 셸 밖 화면은 싣지 않는다', () => {
  for (const path of ['/login', '/invite', '/unlock', '/']) {
    at(path, '?next=/me');
    assert.equal(loginHref('ended'), '/login?notice=ended', path);
  }
});

test('SCR-028 다른 사이트나 관제 화면이 아닌 주소로는 돌려보내지 않는다', () => {
  at('/login');
  for (const planted of [null, '', 'me', '//evil.example/accounts', '/\\evil.example/accounts', '/\t/evil.example/accounts', 'https://evil.example/accounts', 'javascript:alert(1)', '/login', '/no-such', '/accountsx']) {
    assert.equal(returnPlaceOf(planted), null, String(planted));
  }
});
