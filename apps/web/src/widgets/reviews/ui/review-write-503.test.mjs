// SCR-016 후기 쓰기가 자격을 확인하지 못한 것(서버 멈춤·연결 끊김)을 '예매하지 않았다'로 말하지 않는지 본다(FIX-api-client-long-retry-2026-12-22 LR-09, ADR-0515).
// 모달 부품과 api-client를 진짜로 그리고 누른다. 실행부는 shared/lib/test-render.mjs가 준다.
// 서버 답의 꼴은 core-svc review 모듈이다: application/review-feature.ts(기능 꺼짐), application/reviews.ts(자격 확인 불가·예매하지 않음).
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { flat, offline, ok, open, status, textOf } from '../../../shared/lib/test-render.mjs';

const API = 'https://api.peaket.example';
process.env.NEXT_PUBLIC_API_ORIGIN = API;
// 창 틀이 초점 자리를 찾을 때 묻는 브라우저 이름들. 실행부에는 초점이 없어 아무것도 HTMLElement가 아니다
globalThis.HTMLElement ??= class HTMLElement {};
globalThis.requestAnimationFrame ??= (fn) => setImmediate(fn);
globalThis.cancelAnimationFrame ??= (id) => clearImmediate(id);
const EVENT = '0190f3a1-7c2e-7a00-8000-00000000e001';
const PATH = `/events/${EVENT}`;
const ELIGIBILITY = `GET /v1/events/${EVENT}/review-eligibility`;
const CREATE = `POST /v1/events/${EVENT}/reviews`;

// 두 문장을 제목과 본문으로 나눠도 된다
const DOWN = /지금은 후기를 쓸 수 없습니다\.?\s*잠시 뒤 다시 시도해 주세요/;
const NOT_BUYER = '공연이 끝난 뒤 이 회차를 예매하신 분만 후기를 쓸 수 있습니다';
const LOGIN = '로그인하면 후기를 쓸 수 있습니다';
const NOT_SENT = /후기를 보내지 못했습니다\. 잠시 뒤 다시 시도해 주세요/;
const REFRESH = 'POST /v1/identity/access-tokens';
/** 답을 주지 않는다. 요청 코드의 시간 초과(10초)가 끊는다 */
const silent = () => new Promise(() => {});
const OUTAGES = [
  ['후기 기능 꺼짐', status(503, 'review-feature-off', { 'retry-after': '60' })],
  ['예매 확인 서비스 멈춤', status(503, 'review-eligibility-unavailable', { 'retry-after': '5' })],
];

function serverOf(routes) {
  const table = {
    [`GET /v1/events/${EVENT}/reviews`]: ok({ items: [], nextCursor: null }),
    [`GET /v1/events/${EVENT}/review-summary`]: ok({ averageRating: null, count: 0, recent: [] }),
    [ELIGIBILITY]: ok({ eligible: true }),
    ...routes,
  };
  const calls = [];
  return {
    routes: table,
    calls,
    of: (key) => calls.filter((c) => c.key === key),
    async fetch(input, init = {}) {
      const url = new URL(String(input));
      assert.equal(url.origin, API, '팬 API가 아닌 곳을 불렀다');
      const key = `${init.method ?? 'GET'} ${url.pathname}`;
      calls.push({ key, method: init.method, path: url.pathname, body: init.body });
      assert.ok(table[key], `정하지 않은 요청: ${key}`);
      const aborted = new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true }));
      return Promise.race([Promise.resolve().then(() => table[key]()), aborted]);
    },
  };
}

function openWrite(t, routes = {}) {
  // 다시 보내기의 기다림만 시험이 돌린다(5초 답을 실제로 기다리지 않게)
  t.mock.timers.enable({ apis: ['setTimeout'] });
  return open(t, {
    pathname: PATH,
    search: '?review=new',
    server: serverOf(routes),
    screen: async () => {
      // 모달은 body에 포털로 그린다. react-dom이 요소인지 이 값으로 확인한다
      document.body.nodeType = 1;
      const { ReviewModalsClient } = await import('./ReviewModalsClient.tsx');
      const init = { kind: 'write', reviewId: '', photo: 1, from: 'detail', preview: null };
      return createElement(ReviewModalsClient, { init, path: PATH, guest: false, title: '바다의 노래', rounds: [{ value: EVENT, label: '12/25(금) 19:00' }], currentRound: EVENT, loginHref: '/login' });
    },
  });
}

/** 요청 코드가 스스로 다시 보내는 동안을 지나 보낸다. 시간 초과 세 번(10초씩)과 그 사이 기다림까지 넉넉히 돈다 */
async function passRetries(t, s, done) {
  for (let i = 0; i < 10 && !done(); i += 1) {
    await s.settle();
    if (done()) return;
    t.mock.timers.tick(6_001);
    await s.settle();
  }
}
const said = (s) => [...s.frames, s.tree()].map(textOf);
const never = (s, text) => said(s).forEach((shown, i) => assert.ok(!shown.includes(text), `${i}번째 그림이 '${text}'라고 했다`));
const field = (s) => s.all((n) => n.tag === 'textarea')[0];
const star = (s, n) => s.all((x) => x.tag === 'input' && x.props.type === 'radio' && x.props.value === n)[0];
/** 실행부의 누르기는 폼 보내기까지 잇지 않아 폼의 onSubmit을 부른다 */
async function submit(s) {
  const [form] = s.all((n) => n.tag === 'form');
  assert.ok(flat(form).some((n) => n.tag === 'button' && n.props.type === 'submit' && !n.props.disabled), '누를 수 있는 [등록]이 없다');
  form.props.onSubmit({ preventDefault() {} });
  await s.settle();
}
const DRAFT = '무대가 가까워 배우의 표정까지 잘 보였습니다.';
async function write(s) {
  await s.until(() => field(s) !== undefined, '후기 쓰기 칸');
  await s.change(star(s, 4), 4);
  await s.change(field(s), DRAFT);
}

for (const [i, [why, answer]] of OUTAGES.entries()) {
  test(`FE-T4 LR-09 ${'①②'[i]} 쓰기를 열 때 503(${why})이면 지금은 쓸 수 없다고 하고, 예매 이야기를 하지 않는다`, async (t) => {
    const s = await openWrite(t, { [ELIGIBILITY]: answer });
    await passRetries(t, s, () => DOWN.test(s.text()));
    assert.match(s.text(), DOWN);
    assert.doesNotMatch(s.text(), /확인하는 중/);
    never(s, NOT_BUYER);
  });

  test(`FE-T4 LR-09 ${'③④'[i]} 등록을 눌렀을 때 503(${why})이면 같은 말을 하고, 쓰던 글과 별점이 남아 다시 보낼 수 있다`, async (t) => {
    const s = await openWrite(t, { [CREATE]: answer });
    await write(s);
    await submit(s);
    await passRetries(t, s, () => s.alerts() !== '');
    assert.match(s.alerts(), DOWN);
    never(s, NOT_BUYER);
    assert.equal(field(s).props.value, DRAFT);
    assert.equal(star(s, 4).props.checked, true);

    const before = s.server.of(CREATE).length;
    s.server.routes[CREATE] = status(409, 'review-already-written');
    await submit(s);
    const sent = s.server.of(CREATE).slice(before);
    assert.equal(sent.length, 1);
    const { rating, body } = JSON.parse(sent[0].body);
    assert.deepEqual({ rating, body }, { rating: 4, body: DRAFT });
  });
}

test('FE-T4 LR-09 ⑤ 예매하지 않은 사람에게는 지금 글 그대로 말한다(열 때 200 NOT_PURCHASER)', async (t) => {
  const s = await openWrite(t, { [ELIGIBILITY]: ok({ eligible: false, reason: 'NOT_PURCHASER' }) });
  await s.until(() => s.text().includes(NOT_BUYER), '예매하신 분만이라는 안내');
  assert.doesNotMatch(s.text(), DOWN);
});

test('FE-T4 LR-09 ⑥ 예매하지 않은 사람에게는 지금 글 그대로 말한다(등록할 때 403 review-not-purchaser)', async (t) => {
  const s = await openWrite(t, { [CREATE]: status(403, 'review-not-purchaser') });
  await write(s);
  await submit(s);
  await s.until(() => s.text().includes(NOT_BUYER), '예매하신 분만이라는 안내');
  assert.doesNotMatch(s.text(), DOWN);
});

for (const [n, why, routes] of [
  ['⑦', '500', { [ELIGIBILITY]: status(500) }],
  ['⑧', '502', { [ELIGIBILITY]: status(502) }],
  ['⑨', '연결 끊김', { [ELIGIBILITY]: offline }],
  ['⑩', '시간 초과', { [ELIGIBILITY]: silent }],
  ['⑪', '401 뒤의 토큰 갱신이 503', { [ELIGIBILITY]: status(401), [REFRESH]: status(503) }],
  ['⑫', '401 뒤의 토큰 갱신이 연결 끊김', { [ELIGIBILITY]: status(401), [REFRESH]: offline }],
]) {
  test(`FE-T4 LR-09 ${n} 쓰기를 열 때 자격을 확인하지 못하면(${why}) 지금은 쓸 수 없다고 하고, 예매나 로그인 이야기를 하지 않는다`, async (t) => {
    const s = await openWrite(t, routes);
    await passRetries(t, s, () => DOWN.test(s.text()));
    assert.match(s.text(), DOWN);
    never(s, NOT_BUYER);
    never(s, LOGIN);
  });
}

test('FE-T4 LR-09 ⑬ 토큰 갱신이 거절되면(401) 지금처럼 로그인을 안내한다', async (t) => {
  const s = await openWrite(t, { [ELIGIBILITY]: status(401), [REFRESH]: status(401) });
  await s.until(() => s.text().includes(LOGIN), '로그인 안내');
  assert.doesNotMatch(s.text(), DOWN);
  never(s, NOT_BUYER);
});

for (const [n, why, answer] of [['⑭', '500', status(500)], ['⑮', '연결 끊김', offline]]) {
  test(`FE-T4 LR-09 ${n} 등록을 눌렀을 때 ${why}이면 보내지 못했다는 지금 글 그대로 말하고, 쓰던 글과 별점이 남는다`, async (t) => {
    const s = await openWrite(t, { [CREATE]: answer });
    await write(s);
    await submit(s);
    await passRetries(t, s, () => s.alerts() !== '');
    assert.match(s.alerts(), NOT_SENT);
    assert.doesNotMatch(s.text(), DOWN);
    never(s, NOT_BUYER);
    assert.equal(field(s).props.value, DRAFT);
    assert.equal(star(s, 4).props.checked, true);
  });
}
