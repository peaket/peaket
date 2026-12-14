// 전체 이동과 클라이언트 이동 가르기(docs/frontend.md §2.7·§5.14.1, 계획 docs/review/plans/FIX-demo-findings-2026-12-14.md §2 D1·§4 T1).
// 브라우저는 문서를 처음 연 주소의 CSP를 그 문서가 끝날 때까지 쓴다. 그래서 권한(변형)이 더 필요한 화면으로는 문서를 새로 연다.
// 실행: pnpm --filter @peaket/web exec node --test src/shared/lib/document-navigation.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { documentNavigationHref, needsDocumentNavigation, needsOf } from './document-navigation.ts';

/** 캐시 화면 묶음에서 변형이 있는 화면(docs/frontend.md §5.14.1 묶음 A의 '+' 줄: 공연 상세는 사람 확인·본인확인, 월렛·스태프 초대는 본인확인) */
const RULES = [
  { pattern: '/events/[id]', needs: ['humanCheck', 'identityForm'] },
  { pattern: '/[locale]/events/[id]', needs: ['humanCheck', 'identityForm'] },
  { pattern: '/my/tickets', needs: ['identityForm'] },
  { pattern: '/my/tickets/[ticketId]', needs: ['identityForm'] },
  { pattern: '/staff/invitations', needs: ['identityForm'] },
];

const WWW = 'https://www.peaket.example';
/** 왼쪽 단추로 그냥 누른 같은 창 링크. 바꿀 칸만 넘긴다 */
const click = (href, over = {}) => ({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, href, target: null, download: false, ...over });
/** 문서를 from에서 처음 열고 at(없으면 from)을 보는 중에 to를 눌렀을 때 */
const go = (from, to, { at = from, ...over } = {}) => documentNavigationHref(click(new URL(to, WWW).href, over), `${WWW}${from}`, `${WWW}${at}`, RULES);

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T1 ① 주소에 맞는 화면의 권한을 고른다([이름]은 조각 하나, 끝 / 무시, 없으면 빈 목록)', () => {
  assert.deepEqual(needsOf('/events/e-1', RULES), ['humanCheck', 'identityForm']);
  assert.deepEqual(needsOf('/events/e-1/', RULES), ['humanCheck', 'identityForm']);
  assert.deepEqual(needsOf('/en/events/e-1', RULES), ['humanCheck', 'identityForm']);
  assert.deepEqual(needsOf('/my/tickets', RULES), ['identityForm']);
  assert.deepEqual(needsOf('/my/tickets/t-1', RULES), ['identityForm']);
  for (const p of ['/', '/search', '/events', '/events/', '/events/e-1/shuffle-proof', '/en/x/events/e-1', '/my/tickets/t-1/transfer', '/my']) assert.deepEqual(needsOf(p, RULES), [], p);
  assert.deepEqual(needsOf('/events/e-1', []), [], '규칙이 없으면 빈 목록');
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T1 ② 고정 조각이 많은 틀이 먼저다(규칙을 적은 차례와 상관없다)', () => {
  const dynamic = { pattern: '/login/[provider]', needs: ['a'] };
  const fixed = { pattern: '/login/link', needs: ['b'] };
  for (const rules of [[dynamic, fixed], [fixed, dynamic]]) {
    assert.deepEqual(needsOf('/login/link', rules), ['b']);
    assert.deepEqual(needsOf('/login/kakao', rules), ['a']);
  }
  assert.deepEqual(needsOf('/axb', [{ pattern: '/a.b', needs: ['a'] }]), [], '틀의 점은 글자 그대로 본다');
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T1 ③ 목표의 권한이 문서를 처음 연 주소의 권한에 다 들 때만 클라이언트 이동이다', () => {
  const full = [['/', '/events/e-1'], ['/search', '/en/events/e-1'], ['/', '/my/tickets'], ['/my/tickets', '/events/e-1'], ['/staff/invitations', '/events/e-1']];
  for (const [from, to] of full) assert.equal(needsDocumentNavigation(from, to, RULES), true, `${from} → ${to}`);
  const client = [['/events/e-1', '/'], ['/events/e-1', '/events/e-2'], ['/events/e-1', '/en/events/e-1'], ['/events/e-1', '/my/tickets'], ['/my/tickets', '/my/tickets/t-1'], ['/', '/search'], ['/', '/no/such/page']];
  for (const [from, to] of client) assert.equal(needsDocumentNavigation(from, to, RULES), false, `${from} → ${to}`);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T1 ④ 홈에서 공연 상세·로케일 상세·월렛을 누르면 쿼리·조각까지 그대로인 절대 주소를 준다', () => {
  for (const to of ['/events/e-1', '/en/events/e-1', '/my/tickets', '/events/e-1?from=home&q=%EB%B4%84#reviews']) assert.equal(go('/', to), `${WWW}${to}`);
  for (const target of ['', '_self']) assert.equal(go('/', '/events/e-1', { target }), `${WWW}/events/e-1`, `target=${JSON.stringify(target)}`);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T1 ⑤ 권한이 더 필요하지 않은 이동은 null이다(클라이언트 이동에 맡긴다)', () => {
  for (const [from, to] of [['/events/e-1', '/'], ['/events/e-1', '/events/e-2'], ['/events/e-1', '/my/tickets'], ['/', '/search'], ['/', '/events/x/shuffle-proof']]) assert.equal(go(from, to), null, `${from} → ${to}`);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T1 ⑥ 지금 화면이 아니라 문서를 처음 연 주소의 권한으로 가른다', () => {
  // 상세에서 열어 홈으로 클라이언트 이동한 문서는 여전히 상세의 CSP다
  assert.equal(go('/events/e-1', '/events/e-2', { at: '/' }), null);
  // 홈에서 연 문서는 어느 화면을 보고 있든 홈의 CSP다
  assert.equal(go('/', '/events/e-2', { at: '/events/e-1' }), `${WWW}/events/e-2`);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T1 ⑦ 보조키·다른 단추·이미 막은 클릭·새 창·내려받기는 건드리지 않는다', () => {
  const left = [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, { button: 2 }, { defaultPrevented: true }, { target: '_blank' }, { target: 'help' }, { download: true }];
  for (const over of left) assert.equal(go('/', '/events/e-1', over), null, JSON.stringify(over));
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T1 ⑧ 다른 출처·http(s)가 아닌 주소·틀린 주소는 null이다', () => {
  const hrefs = ['https://evil.example/events/e-1', 'http://www.peaket.example/events/e-1', 'https://www.peaket.example:8443/events/e-1', 'https://partner.peaket.example/events/e-1', 'mailto:help@peaket.example', 'tel:15440000', 'javascript:void(0)', 'http://[', 'https://'];
  for (const href of hrefs) assert.equal(documentNavigationHref(click(href), `${WWW}/`, `${WWW}/`, RULES), null, href);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T1 ⑨ 지금 화면과 조각(#)만 다르면 null, 쿼리가 다르면 전체 이동이다', () => {
  // 홈에서 연 문서로 상세를 보는 중(뒤로 가기·router 이동 등으로 왔을 때)에도 화면 안 이동은 문서를 새로 열지 않는다
  assert.equal(go('/', '/events/e-1#reviews', { at: '/events/e-1' }), null);
  assert.equal(go('/', '/events/e-1?tab=info#reviews', { at: '/events/e-1?tab=info#top' }), null);
  assert.equal(go('/', '/events/e-1?tab=info', { at: '/events/e-1' }), `${WWW}/events/e-1?tab=info`);
});

test('[ASVS v5.0.0-3.4.3] FIX-demo-findings T1 ⑩ 이동을 스스로 맡는 링크(selfNavigates)는 권한이 더 필요해도 null이고, 거짓이거나 없으면 앞과 같다', () => {
  assert.equal(go('/', '/events/e-1', { selfNavigates: true }), null);
  for (const over of [{ selfNavigates: false }, { selfNavigates: undefined }, {}]) assert.equal(go('/', '/events/e-1', over), `${WWW}/events/e-1`, JSON.stringify(over));
  assert.equal(go('/', '/search', { selfNavigates: false }), null);
});
