// 후기 요약·목록을 공연 페이지와 후기 모달이 한 캐시로 읽는지 본다(FE-T50 ⑲~㉔, docs/frontend.md §3.1.1, ADR-0600).
// 부품·api-client·TanStack Query는 진짜이고 바꾼 것은 네트워크와 브라우저 전역뿐이다. 요청은 서버 대역이 받은 것을 센다.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createElement, useState } from 'react';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { held, ok, open, status } from '../../../shared/lib/test-render.mjs';

const API = 'https://api.peaket.example';
process.env.NEXT_PUBLIC_API_ORIGIN = API;
globalThis.HTMLElement ??= class HTMLElement {};

const EVENT = '0190f3a1-7c2e-7a00-8000-00000000e001';
const PATH = `/events/${EVENT}`;
const LIST = `GET /v1/events/${EVENT}/reviews`;
const SUMMARY = `GET /v1/events/${EVENT}/review-summary`;
const CREATE = `POST /v1/events/${EVENT}/reviews`;
const review = (n, over = {}) => ({ reviewId: `rv-${n}`, eventId: EVENT, authorDisplay: '지**', rating: 5, body: `후기 본문 ${n}`, createdAt: '2026-12-01T00:00:00Z', images: [], status: 'VISIBLE', ...over });

function reviewServer(routes = {}) {
  const calls = [];
  return {
    routes: {
      [LIST]: ok({ items: [review(1, { mine: true }), review(2)], nextCursor: null }),
      [SUMMARY]: ok({ averageRating: 4.6, count: 128, recent: [] }),
      ...routes,
    },
    calls,
    of: (key) => calls.filter((c) => c.key === key),
    async fetch(input, init = {}) {
      const url = new URL(String(input));
      assert.equal(url.origin, API);
      const key = `${init.method ?? 'GET'} ${url.pathname}`;
      const call = { key, search: url.search, idempotencyKey: new Headers(init.headers).get('idempotency-key') };
      calls.push(call);
      assert.ok(this.routes[key], `정하지 않은 요청: ${key}`);
      return this.routes[key](call);
    },
  };
}

/** 공연 페이지의 별점 줄과, 누르면 열리는 후기 모달. init은 모달의 처음 화면이다 */
const openPage = (t, server, init = { kind: 'list' }) =>
  open(t, {
    pathname: PATH,
    server,
    screen: async () => {
      document.body.nodeType = 1;
      const { HeroRating, ReviewSummaryProvider } = await import('../../../_pages/event-detail/ui/DetailReviews.tsx');
      const { ReviewModalsClient } = await import('./ReviewModalsClient.tsx');
      function Page() {
        const [isOpen, setIsOpen] = useState(false);
        return createElement(
          ReviewSummaryProvider,
          { eventId: EVENT },
          createElement(HeroRating),
          createElement('button', { type: 'button', onClick: () => setIsOpen(!isOpen) }, '모달 여닫기'),
          isOpen ? createElement(ReviewModalsClient, { init: { reviewId: '', photo: 1, from: 'list', preview: null, ...init }, path: PATH, guest: false, title: '바다의 노래', rounds: [{ value: EVENT, label: '12/25(금) 19:00' }], currentRound: EVENT, loginHref: '/login' }) : null,
        );
      }
      return createElement(Page);
    },
  });
const toggleModal = (s) => s.click(s.button('모달 여닫기'));

// 캐시는 문서에 하나라 시험 사이에도 남는다. 세션이 끝난 것으로 알려 비운다
afterEach(async () => {
  const { endSessionInEveryTab } = await import('@peaket/api-client/query/session');
  endSessionInEveryTab();
});

test('FE-T50 ⑲ 공연 페이지와 후기 모달이 같은 요약을 써도 요청은 1번이고, 모달을 닫았다 다시 열어도 목록을 다시 묻지 않는다', async (t) => {
  const s = await openPage(t, reviewServer());
  await s.until(() => s.text().includes('4.6'), '별점 줄');
  await toggleModal(s);
  await s.until(() => s.text().includes('후기 본문 2'), '후기 목록');
  await toggleModal(s);
  await toggleModal(s);
  await s.until(() => s.text().includes('후기 본문 2'), '다시 연 목록');
  assert.equal(s.server.of(SUMMARY).length, 1);
  assert.equal(s.server.of(LIST).length, 1);
  assert.equal(s.server.of(LIST)[0].search, '?sort=LATEST&limit=10');
});

test('FE-T50 ⑳ 후기를 지우면 목록과 요약을 한 번씩만 다시 받고, 공연 페이지의 별점 줄도 바뀐다', async (t) => {
  const s = await openPage(t, reviewServer({ 'DELETE /v1/reviews/rv-1': status(204) }));
  await toggleModal(s);
  await s.until(() => s.text().includes('후기 본문 1'), '내 후기');
  Object.assign(s.server.routes, { [LIST]: ok({ items: [review(2)], nextCursor: null }), [SUMMARY]: ok({ averageRating: 3.9, count: 127, recent: [] }) });
  await s.click(s.button('게시물 rv-1 삭제'));
  await s.click(s.button('지우기'));
  await s.until(() => s.text().includes('3.9'), '바뀐 별점');
  assert.ok(!s.text().includes('후기 본문 1'));
  assert.equal(s.server.of(SUMMARY).length, 2);
  assert.equal(s.server.of(LIST).length, 2);
});

test('FE-T50 ㉑ 다른 탭에서 로그아웃하면 받아 둔 목록이 화면에서 사라지고 새로 묻는다', async (t) => {
  const s = await openPage(t, reviewServer());
  await toggleModal(s);
  await s.until(() => s.text().includes('후기 본문 1'), '앞 사람의 목록');
  const next = held(ok({ items: [], nextCursor: null }));
  s.server.routes[LIST] = next;
  const otherTab = new BroadcastChannel('peaket.session');
  t.after(() => otherTab.close());
  otherTab.postMessage('logout');
  await s.until(() => s.server.of(LIST).length === 2, '새로 묻기');
  assert.ok(!s.text().includes('후기 본문'), '답이 오기 전에도 앞 사람의 목록이 남지 않는다');
  next.release();
  await s.until(() => s.text().includes('아직 후기가 없습니다'), '새 답');
});

test('FE-T50 ㉒ [더 보기]는 다음 쪽만 받아 잇고, 실패하면 받은 목록은 두고 알린다', async (t) => {
  const pages = { '': { items: [review(1)], nextCursor: 'c2' }, c2: { items: [review(2)], nextCursor: 'c3' } };
  const cursorOf = ({ search }) => new URLSearchParams(search).get('cursor') ?? '';
  const s = await openPage(t, reviewServer({ [LIST]: (call) => (pages[cursorOf(call)] ? ok(pages[cursorOf(call)]) : status(500))() }));
  await toggleModal(s);
  await s.until(() => s.text().includes('후기 본문 1'), '첫 쪽');
  await s.click(s.button('더 보기'));
  await s.until(() => s.text().includes('후기 본문 2'), '둘째 쪽');
  await s.click(s.button('더 보기'));
  await s.until(() => s.text().includes('후기를 더 불러오지 못했습니다'), '실패 알림');
  assert.ok(s.text().includes('후기 본문 1') && s.text().includes('후기 본문 2'));
  assert.deepEqual(s.server.of(LIST).map(cursorOf), ['', 'c2', 'c3']);
});

test('FE-T50 ㉓ 등록의 답을 듣지 못하고 다시 누르면 처음 멱등 키로 보내고, 서버가 거절한 뒤 다시 누르면 새 키로 보낸다', async (t) => {
  const s = await openPage(t, reviewServer({ [`GET /v1/events/${EVENT}/review-eligibility`]: ok({ eligible: true }), [CREATE]: status(500) }), { kind: 'write', from: 'detail' });
  await toggleModal(s);
  const all = (tag) => s.all((n) => n.tag === tag);
  await s.until(() => all('textarea').length === 1, '쓰기 칸');
  await s.change(all('input').find((n) => n.props.type === 'radio' && n.props.value === 4), 4);
  await s.change(all('textarea')[0], '무대가 가까워 배우의 표정까지 잘 보였습니다.');
  const send = async () => {
    all('form')[0].props.onSubmit({ preventDefault() {} });
    await s.settle();
  };
  await send();
  s.server.routes[CREATE] = status(422, 'invalid-body');
  await send();
  await send();
  const [first, again, afterRefusal] = s.server.of(CREATE).map((c) => c.idempotencyKey);
  assert.equal(again, first);
  assert.notEqual(afterRefusal, first);
});

test('FE-T50 ㉔ 정적 공연 페이지의 후기 부분은 첫 묶음에 TanStack Query와 api-client 생성 함수를 싣지 않는다', async () => {
  const src = fileURLToPath(new URL('../../../', import.meta.url));
  const { metafile } = await build({
    entryPoints: [`${src}_pages/event-detail/ui/DetailReviews.tsx`],
    outdir: 'out',
    bundle: true,
    splitting: true,
    format: 'esm',
    write: false,
    metafile: true,
    alias: { '@': src.replace(/[\\/]$/, '') },
    external: ['next/*', 'react', 'react-dom'],
    loader: { '.css': 'empty' },
    logLevel: 'silent',
  });
  const outputs = Object.entries(metafile.outputs);
  const [entry] = outputs.find(([, o]) => o.entryPoint?.endsWith('DetailReviews.tsx'));
  // 첫 묶음: 진입 파일과 거기서 정적으로 이어지는 덩어리
  const first = new Set();
  const follow = (name) => {
    if (first.has(name) || !metafile.outputs[name]) return;
    first.add(name);
    for (const i of metafile.outputs[name].imports) if (i.kind === 'import-statement') follow(i.path);
  };
  follow(entry);
  const inputsOf = (names) => names.flatMap((n) => Object.keys(metafile.outputs[n].inputs));
  const heavy = (inputs) => inputs.filter((i) => /@tanstack\/(?:query-core|react-query)|gen\/endpoints/.test(i));
  assert.deepEqual(heavy(inputsOf([...first])), []);
  assert.ok(heavy(inputsOf(outputs.map(([n]) => n))).length > 0, '늦게 싣는 덩어리에는 있어야 한다(시험이 빈 것을 보고 있지 않다)');
});
