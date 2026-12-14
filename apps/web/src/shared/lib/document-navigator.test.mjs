// 링크가 아닌 이동(router.push)의 전체 이동 판정(docs/frontend.md §2.7·§5.14.1, 계획 docs/review/plans/FIX-demo-findings-2026-12-14.md §2 '시험 리뷰 뒤의 결정' 1·§4 T7).
// 클릭 가로채기는 router.push를 보지 못한다. 검색 자동완성·알림함은 openHref로 같은 판정을 거친다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { register } from 'node:module';

register('./test-ts-resolve.mjs', import.meta.url);

const RULES = [
  { pattern: '/events/[id]', needs: ['humanCheck', 'identityForm'] },
  { pattern: '/my/tickets', needs: ['identityForm'] },
];
const WWW = 'https://www.peaket.example';

let copies = 0;
/** 기억한 문서는 모듈 상태다. 시험마다 새 모듈을 받아 섞이지 않게 한다(브라우저에서 문서를 새로 연 것과 같다) */
const freshDocument = () => import(`./document-navigator.ts?document=${(copies += 1)}`);
/** 지금 화면 at에서 href로 갈 때 부른 이동(차례대로) */
function open(nav, href, at) {
  const calls = [];
  nav.openHref(href, (h) => calls.push(['push', h]), { assign: (u) => calls.push(['assign', u]), currentUrl: `${WWW}${at}` });
  return calls;
}

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ① 홈에서 연 문서: 공연 상세·월렛은 assign만, 검색은 push만 한 번 부른다', async () => {
  const nav = await freshDocument();
  nav.rememberDocument(`${WWW}/`, RULES);
  assert.deepEqual(open(nav, '/events/e-1', '/'), [['assign', `${WWW}/events/e-1`]]);
  assert.deepEqual(open(nav, '/my/tickets', '/'), [['assign', `${WWW}/my/tickets`]]);
  assert.deepEqual(open(nav, '/search?q=a', '/'), [['push', '/search?q=a']]);
  // 화면이 클라이언트 이동으로 바뀌어도 문서의 권한은 홈 그대로다
  assert.deepEqual(open(nav, '/events/e-2', '/events/e-1'), [['assign', `${WWW}/events/e-2`]]);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ② 상세에서 연 문서: 다른 상세·월렛은 push다(홈을 보는 중이어도)', async () => {
  const nav = await freshDocument();
  nav.rememberDocument(`${WWW}/events/e-1`, RULES);
  assert.deepEqual(open(nav, '/events/e-2', '/events/e-1'), [['push', '/events/e-2']]);
  assert.deepEqual(open(nav, '/my/tickets', '/events/e-1'), [['push', '/my/tickets']]);
  assert.deepEqual(open(nav, '/events/e-2', '/'), [['push', '/events/e-2']]);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ③ 기억한 문서가 없으면 push다', async () => {
  const nav = await freshDocument();
  assert.deepEqual(open(nav, '/events/e-1', '/'), [['push', '/events/e-1']]);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ④ 처음 기억한 문서만 쓰고 뒤의 기억은 무시한다(주소도 규칙도)', async () => {
  const home = await freshDocument();
  home.rememberDocument(`${WWW}/`, RULES);
  home.rememberDocument(`${WWW}/events/e-1`, []);
  assert.deepEqual(open(home, '/events/e-2', '/events/e-1'), [['assign', `${WWW}/events/e-2`]]);

  const detail = await freshDocument();
  detail.rememberDocument(`${WWW}/events/e-1`, RULES);
  detail.rememberDocument(`${WWW}/`, RULES);
  assert.deepEqual(open(detail, '/events/e-2', '/'), [['push', '/events/e-2']]);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ⑤ 상대 주소를 지금 화면에 맞춰 풀고 쿼리·조각을 지킨다. push에는 받은 글자 그대로 넘긴다', async () => {
  const nav = await freshDocument();
  nav.rememberDocument(`${WWW}/`, RULES);
  assert.deepEqual(open(nav, '/events/e-1?from=search&q=%EB%B4%84#reviews', '/search?q=x'), [['assign', `${WWW}/events/e-1?from=search&q=%EB%B4%84#reviews`]]);
  assert.deepEqual(open(nav, 'e-2?tab=info', '/events/e-1'), [['assign', `${WWW}/events/e-2?tab=info`]]);
  assert.deepEqual(open(nav, `${WWW}/events/e-1`, '/'), [['assign', `${WWW}/events/e-1`]]);
  assert.deepEqual(open(nav, '/search?q=%EB%B4%84#top', '/'), [['push', '/search?q=%EB%B4%84#top']]);
  // 지금 화면의 다른 조각으로 가는 것은 문서를 새로 열지 않는다
  assert.deepEqual(open(nav, '/events/e-1#reviews', '/events/e-1'), [['push', '/events/e-1#reviews']]);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ⑥ 넘기지 않으면 브라우저의 지금 주소와 location.assign을 쓴다', async () => {
  const assigned = [];
  const location = { href: `${WWW}/search`, assign: (u) => assigned.push(u) };
  const before = ['location', 'window'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  for (const [k, value] of [['location', location], ['window', { location }]]) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  try {
    const nav = await freshDocument();
    nav.rememberDocument(`${WWW}/`, RULES);
    const pushed = [];
    nav.openHref('/events/e-1', (h) => pushed.push(h));
    nav.openHref('/help', (h) => pushed.push(h));
    assert.deepEqual(assigned, [`${WWW}/events/e-1`]);
    assert.deepEqual(pushed, ['/help']);
  } finally {
    for (const [k, d] of before) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  }
});

/** 왼쪽 단추로 그냥 누른 같은 창 링크 */
const click = (path, over = {}) => ({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, href: `${WWW}${path}`, target: null, download: false, ...over });

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ⑫ 링크 클릭: 기억한 문서가 없으면 null이다', async () => {
  const nav = await freshDocument();
  assert.equal(nav.rememberedHref(click('/events/e-1'), `${WWW}/`), null);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ⑬ 링크 클릭: 지금 화면이 아니라 기억한 문서의 권한으로 가르고, 스스로 옮기는 링크는 null이다', async () => {
  const home = await freshDocument();
  home.rememberDocument(`${WWW}/`, RULES);
  for (const at of ['/search', '/events/e-1']) assert.equal(home.rememberedHref(click('/events/e-2?tab=info'), `${WWW}${at}`), `${WWW}/events/e-2?tab=info`, at);
  assert.equal(home.rememberedHref(click('/help'), `${WWW}/search`), null);
  assert.equal(home.rememberedHref(click('/events/e-1#reviews'), `${WWW}/events/e-1`), null, '지금 화면의 조각');
  assert.equal(home.rememberedHref(click('/events/e-2', { selfNavigates: true }), `${WWW}/search`), null);

  const detail = await freshDocument();
  detail.rememberDocument(`${WWW}/events/e-1`, RULES);
  assert.equal(detail.rememberedHref(click('/events/e-2'), `${WWW}/`), null);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ⑮ 홈에서 연 문서: 공연 상세·월렛 주소는 권한이 모자라고(true) 홈·검색·변형 없는 화면은 아니다', async () => {
  const nav = await freshDocument();
  nav.rememberDocument(`${WWW}/`, RULES);
  for (const path of ['/events/e-1', '/events/e-1/', '/events/e-1?tab=info#reviews', '/my/tickets']) assert.equal(nav.lacksNeeds(`${WWW}${path}`), true, path);
  for (const path of ['/', '/?from=back', '/search?q=a', '/events/e-1/shuffle-proof', '/no/such/page']) assert.equal(nav.lacksNeeds(`${WWW}${path}`), false, path);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ⑯ 상세에서 연 문서(다시 읽은 뒤): 자기 자신·다른 상세·월렛·홈 모두 false다(다시 읽기가 되풀이되지 않는다)', async () => {
  const nav = await freshDocument();
  nav.rememberDocument(`${WWW}/events/e-1`, RULES);
  for (const path of ['/events/e-1', '/events/e-2', '/my/tickets', '/']) assert.equal(nav.lacksNeeds(`${WWW}${path}`), false, path);
  // 일부만 가진 문서(월렛)는 상세에 모자란다
  const wallet = await freshDocument();
  wallet.rememberDocument(`${WWW}/my/tickets`, RULES);
  assert.equal(wallet.lacksNeeds(`${WWW}/my/tickets`), false);
  assert.equal(wallet.lacksNeeds(`${WWW}/events/e-1`), true);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T7 ⑰ 기억한 문서가 없거나 다른 출처·틀린 주소면 false다', async () => {
  const none = await freshDocument();
  assert.equal(none.lacksNeeds(`${WWW}/events/e-1`), false);
  const home = await freshDocument();
  home.rememberDocument(`${WWW}/`, RULES);
  // 빈 통과 막기: 같은 경로가 우리 출처면 true다
  assert.equal(home.lacksNeeds(`${WWW}/events/e-1`), true);
  for (const url of ['https://evil.example/events/e-1', 'http://www.peaket.example/events/e-1', 'https://www.peaket.example:8443/events/e-1', 'about:blank', 'http://[', '']) assert.equal(home.lacksNeeds(url), false, JSON.stringify(url));
});
