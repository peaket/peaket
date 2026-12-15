// 언어 고르기와 로케일 주소(NFR-024, ADR-0461)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseLocale, localeHrefsOf, localeOfCountry } from './locale-choice.ts';
import { hasLocalePage, localizeHref, splitLocale } from './locale-routes.ts';

const ask = (o) => chooseLocale({ pathname: '/', search: '', cookie: undefined, country: undefined, acceptLanguage: 'en-US', ...o });

test('NFR-024 L10N ① 처음 온 사람은 접속한 나라의 언어로 간다', () => {
  assert.deepEqual(ask({ country: 'JP' }), { kind: 'move', location: '/ja' });
  assert.deepEqual(ask({ country: 'TW', pathname: '/shop', search: '?filter=merch' }), { kind: 'move', location: '/zh/shop?filter=merch' });
  assert.deepEqual(ask({ country: 'FR', pathname: '/search' }), { kind: 'move', location: '/en/search' });
  assert.deepEqual(ask({ country: 'KR' }), { kind: 'stay' });
});

test('NFR-024 L10N ② 나라를 모르면(머리가 없거나 꼴이 틀리면) 옮기지 않는다', () => {
  for (const country of [undefined, '', 'XXX', '1?']) assert.deepEqual(ask({ country }), { kind: 'stay' });
  assert.equal(localeOfCountry('jp'), 'ja');
});

test('NFR-024 L10N ③ 직접 고른 언어가 나라보다 앞선다', () => {
  assert.deepEqual(ask({ country: 'JP', cookie: 'ko' }), { kind: 'stay' });
  assert.deepEqual(ask({ country: 'KR', cookie: 'zh' }), { kind: 'move', location: '/zh' });
  assert.deepEqual(ask({ country: 'JP', cookie: '<script>' }), { kind: 'move', location: '/ja' });
});

test('NFR-024 L10N ④ 브라우저 첫 언어가 한국어면 해외에서도 한국어로 둔다', () => {
  assert.deepEqual(ask({ country: 'US', acceptLanguage: 'ko-KR,ko;q=0.9,en;q=0.8' }), { kind: 'stay' });
  assert.deepEqual(ask({ country: 'US', acceptLanguage: 'en-US,ko;q=0.8' }), { kind: 'move', location: '/en' });
});

test('NFR-024 L10N ⑤ 한국어로 되돌리는 링크는 쿼리를 지우고 고른 값을 기억한다', () => {
  assert.deepEqual(ask({ pathname: '/shop', search: '?lang=ko&q=1', cookie: 'en' }), { kind: 'move', location: '/shop?q=1', remember: 'ko' });
});

test('NFR-024 L10N ⑥ 로케일 화면이 없는 주소와 이미 접두가 있는 주소는 옮기지 않는다', () => {
  for (const pathname of ['/staff', '/verify/return', '/login/kakao', '/login/callback/kakao', '/queue/e-1', '/shop/p-1/queue', '/en/shop', '/ja']) {
    assert.deepEqual(ask({ pathname, cookie: 'ja' }), { kind: 'stay' }, pathname);
  }
  assert.ok(hasLocalePage('/login/link'));
});

test('NFR-024 L10N ⑦ 링크는 같은 출처 화면만 바꾸고 쿼리와 해시를 지킨다', () => {
  assert.equal(localizeHref('/events/e-1?review=new#sec', 'en'), '/en/events/e-1?review=new#sec');
  assert.equal(localizeHref('/', 'ja'), '/ja');
  for (const href of ['https://a.example/shop', '//a.example/shop', '#main', '/staff', '/en/shop', '/v1/home']) assert.equal(localizeHref(href, 'en'), href);
  assert.equal(localizeHref('/shop', 'ko'), '/shop');
  assert.deepEqual(splitLocale('/english'), { locale: 'ko', path: '/english' });
  assert.deepEqual(splitLocale('/zh'), { locale: 'zh', path: '/' });
});

test('NFR-024 L10N ⑧ 언어를 바꾸면 보던 화면과 쿼리가 그대로 이어진다', () => {
  assert.deepEqual(localeHrefsOf({ pathname: '/ja/search', search: '?q=LUMEN' }), {
    ko: '/search?q=LUMEN&lang=ko',
    en: '/en/search?q=LUMEN',
    ja: '/ja/search?q=LUMEN',
    zh: '/zh/search?q=LUMEN',
  });
  assert.deepEqual(localeHrefsOf({ pathname: '/staff', search: '' }), { ko: '/?lang=ko', en: '/en', ja: '/ja', zh: '/zh' });
});

test('NFR-024 L10N ⑩ 언어를 밝히지 않는 요청(검색 로봇)은 해외에서 와도 옮기지 않는다', () => {
  for (const acceptLanguage of [undefined, '']) assert.deepEqual(ask({ country: 'US', acceptLanguage }), { kind: 'stay' });
});

test('[ASVS v5.0.0-3.7.2] NFR-024 L10N ⑪ 다른 출처로 읽힐 수 있는 경로는 어느 갈래(?lang=ko·쿠키·나라)로도 다른 출처 이동 주소를 내지 않는다(RV-01)', () => {
  // 엣지 함수는 Next 서버처럼 `//`를 미리 정리해 주지 않는다(ADR-0461 '남는 한계'). 같은 출처의 꼴은 safeNext(docs/frontend.md §5.14)와 같다:
  // `/`로 시작하고 `//`·`/\`로 시작하지 않으며 제어 문자·백슬래시가 없고, 브라우저가 풀어도 같은 출처다
  const ORIGIN = 'https://www.peaket.example';
  const sameOrigin = (loc) =>
    loc.startsWith('/') && !loc.startsWith('//') && !loc.startsWith('/\\') && !/[\u0000-\u001f\u007f\\]/.test(loc) && new URL(loc, ORIGIN).origin === ORIGIN;
  const tricky = ['//evil.example/x', '/\\evil.example/x', '/\\\\evil.example', '/\t/evil.example/x', '/\n/evil.example', '/\r//evil.example', '///evil.example/x', '/%5cevil.example'];
  const bad = [];
  for (const pathname of tricky) {
    for (const o of [
      { search: '?lang=ko' },
      { search: '?lang=ko&q=1', cookie: 'en' },
      { search: '', cookie: 'ja' },
      { search: '', country: 'JP' },
    ]) {
      const r = ask({ pathname, ...o });
      if (r.kind === 'move' && !sameOrigin(r.location)) bad.push(`${JSON.stringify(pathname)} ${JSON.stringify(o)} → ${JSON.stringify(r.location)}`);
    }
  }
  assert.deepEqual(bad, []);
  // 정상 주소의 한국어 되돌리기는 그대로다
  assert.deepEqual(ask({ pathname: '/shop', search: '?lang=ko&q=1', cookie: 'en' }), { kind: 'move', location: '/shop?q=1', remember: 'ko' });
  assert.deepEqual(ask({ pathname: '/', search: '?lang=ko' }), { kind: 'move', location: '/', remember: 'ko' });
});
