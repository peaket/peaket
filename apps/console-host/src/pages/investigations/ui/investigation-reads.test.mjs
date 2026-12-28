// SCR-070 부정 거래 조사의 읽기와 쓰기(FE-T50, LCH-310, ADR-0600). 진짜 연결 화면을 열고 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, held, offline, ok, open, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const E = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const REPORT = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e77';
const OVERVIEW = `/v1/ops/events/${E}/fraud-overview`;
const CLUSTERS = '/v1/ops/fraud-clusters';
const CASES = '/v1/ops/fraud-cases';
const POSTS = '/v1/ops/external-posts';
const EVENT = { eventId: E, title: 'LUMEN 콘서트', startsAt: '2026-12-25T09:00:00.000Z', openAt: '2026-12-01T09:00:00.000Z', saleEndsAt: '2026-12-24T09:00:00.000Z', status: 'ON_SALE' };
const HOUR = 3_600_000;
const inMs = (ms) => new Date(Date.now() + ms).toISOString();
const page = (items, nextCursor = null) => ok({ items, nextCursor });
const cluster = (n, over = {}) => ({ clusterId: `cl-${n}`, generation: 2, accountCount: n, purchaseCount: 27, limitPerPerson: 4, scoreBand: 'HIGH', sharedAttributes: ['PAYMENT_METHOD'], signals: ['VELOCITY'], caseId: null, ...over });
const fraudCase = (over = {}) => ({ caseId: 'case-aaaa1111', status: 'INVESTIGATING', reasonCategory: 'LIMIT_EVASION', accountCount: 9, ticketCount: 27, assigneeId: 'adm-1', appealDueAt: null, cancelDeadlineAt: inMs(100 * HOUR), ...over });
const overview = (over = {}) => ({
  eventId: E,
  snapshot: { version: 2, frozenAt: '2026-12-10T18:00:00.000Z', invHash: 'a'.repeat(64), late: false },
  latestRun: { generation: 2, status: 'DONE', autoRetriesLeft: 0, clusterCount: 1 },
  rerunAllowed: false,
  summary: { clusterCount: 1, caseCount: 2, byStatus: { INVESTIGATING: 1, REVERSED: 1 }, actionedTicketCount: 17, restrictedAccountCount: 3, appealAcceptedRatio: 0.5 },
  cancelDeadlineAt: inMs(100 * HOUR),
  sourceExpiresAt: inMs(1000 * HOUR),
  ...over,
});

async function openInvestigations(t, routes = {}, { url = `/investigations?event=${E}`, wide = true } = {}) {
  const server = serverOf({ 'GET /v1/ops/events': ok({ items: [EVENT], hasMore: false }), [`GET ${OVERVIEW}`]: ok(overview()), [`GET ${CLUSTERS}`]: page([cluster(1)]), [`GET ${CASES}`]: page([]), [`GET ${POSTS}`]: page([]), ...routes });
  let router;
  const s = await open(t, {
    pathname: '/investigations',
    server,
    wide,
    screen: async () => {
      const { setLiveEvent } = await import('@/shared/api/live');
      setLiveEvent(null);
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const client = await freshQueryClient();
      router = createMemoryRouter([{ path: '/investigations', element: createElement(ConnectedPage) }, { path: '/investigations/:caseId', element: createElement('p', null, '작업대') }], { initialEntries: [url] });
      return createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }));
    },
  });
  await s.settle();
  return Object.assign(s, { where: () => router.state.location.pathname });
}
const asked = (s) => [OVERVIEW, CLUSTERS, CASES, POSTS].map((path) => s.server.count('GET', path));
const dialog = (s) => s.all((n) => n.getAttribute('role') === 'dialog').at(-1);
const posted = (s, path) => s.server.calls.filter((c) => c.method === 'POST' && c.path === path);
function field(s, label) {
  const found = s.all((n) => n.tag === 'label' && textOf(n).startsWith(label))[0];
  assert.ok(found, `[${label}] 칸이 없다`);
  const id = found.getAttribute('for');
  return id ? s.all((n) => n.getAttribute('id') === id)[0] : found.querySelector('input,textarea,select');
}

test('SCR-070 회차를 고르지 않았으면 회차 목록을 보이고, 고르면 그 회차를 연다(회차 번호를 적게 하지 않는다)', async (t) => {
  const s = await openInvestigations(t, {}, { url: '/investigations' });
  assert.deepEqual(asked(s), [0, 0, 0, 0]);
  await s.click(s.button(/LUMEN 콘서트/));
  await s.until(() => s.text().includes('후보 묶음'), '회차');
  assert.deepEqual(asked(s), [1, 1, 1, 1]);
});

test('SCR-070 머리·요약·두 표는 정본의 칸을 채우고 코드와 원시 시각을 보이지 않는다', async (t) => {
  const s = await openInvestigations(t, { [`GET ${CASES}`]: page([fraudCase({ appealDueAt: inMs(48 * HOUR), status: 'APPEAL_PENDING' })]) });
  const text = s.text();
  for (const shown of ['고정됨 · 판 2', '취소 마감까지', '17장', '지금 이용 제한 중인 계정 3개', '이의 인정 1', '구매 27 / 한도 4', '결제 수단', '속도 규칙', '1인 매수 제한 회피', '사건 …aaaa1111', '남은 시간']) assert.ok(text.includes(shown), shown);
  for (const code of ['VELOCITY', 'PAYMENT_METHOD', 'LIMIT_EVASION', 'APPEAL_PENDING', 'cl-1', '2026-12-10T', E]) assert.ok(!text.includes(code), code);
});

test('SCR-070 정렬을 바꾸면 후보 묶음만, 상태를 고르면 사건만 서버에 다시 묻는다. 이의 인정도 고를 수 있다', async (t) => {
  const s = await openInvestigations(t);
  await s.change(s.all((n) => n.tag === 'select')[0], 'PURCHASE_RATIO_DESC');
  await s.click(s.button(/^이의 인정/));
  assert.deepEqual(asked(s), [1, 2, 2, 1]);
  const last = (path) => s.server.calls.filter((c) => c.path === path).at(-1).query;
  assert.match(last(CLUSTERS), /sort=PURCHASE_RATIO_DESC/);
  assert.match(last(CASES), /REVERSED/);
});

test('LCH-310 목록 하나를 읽지 못하면 그 자리에 다시 시도를 두고 나머지를 그린다. 게시물 저장소가 없으면(404) 등록만 막는다', async (t) => {
  const s = await openInvestigations(t, { [`GET ${CASES}`]: status(503), [`GET ${POSTS}`]: status(404, 'not-found') });
  await s.until(() => s.alerts().includes('사건 목록을 불러오지 못했습니다'), '오류');
  assert.ok(s.text().includes('구매 27 / 한도 4'));
  assert.ok(s.text().includes('증거 저장소가 연결되지 않아'));
  assert.equal(s.buttons('게시물 등록').length, 0);
  s.server.routes[`GET ${CASES}`] = page([fraudCase()]);
  await s.click(s.button('다시 시도'));
  await s.until(() => s.text().includes('사건 …aaaa1111'), '다시 읽기');
});

test('SCR-070 후보가 없는 까닭을 가려 적는다: 계산 전, 다시 하는 중, 실패, 후보 없음, 보존 기간 지남', async (t) => {
  const s = await openInvestigations(t, { [`GET ${CLUSTERS}`]: page([]), [`GET ${OVERVIEW}`]: ok(overview({ snapshot: null, latestRun: null })) });
  assert.match(s.text(), /고정 전[^]*2시간 안에 나옵니다/);
  const show = async (over) => {
    s.server.routes[`GET ${OVERVIEW}`] = ok(overview(over));
    await s.click(s.button('새로 고침'));
    await s.settle();
    return s.text();
  };
  assert.match(await show({ latestRun: { generation: 2, status: 'FAILED', autoRetriesLeft: 2 } }), /자동으로 다시 하고 있습니다\(2\/3\)/);
  assert.equal(s.buttons('다시 돌리기').length, 0);
  assert.match(await show({ latestRun: { generation: 2, status: 'FAILED', autoRetriesLeft: 0 }, rerunAllowed: true }), /후보 묶음을 만들지 못했습니다/);
  assert.equal(s.buttons('다시 돌리기').length, 1);
  assert.match(await show({}), /후보로 묶인 계정이 없습니다/);
  assert.match(await show({ sourceExpiresAt: inMs(-HOUR) }), /보존 기간이 지났습니다/);
});

test('LCH-310 후보 찾기를 다시 돌리면 멱등 키를 싣고 머리와 후보만 다시 읽는다', async (t) => {
  const RUN = `/v1/ops/events/${E}/fraud-cluster-runs`;
  const s = await openInvestigations(t, { [`GET ${OVERVIEW}`]: ok(overview({ rerunAllowed: true, latestRun: { generation: 1, status: 'FAILED', autoRetriesLeft: 0 } })), [`POST ${RUN}`]: ok({}) });
  await s.click(s.button('다시 돌리기'));
  assert.ok(posted(s, RUN)[0].headers['idempotency-key']);
  assert.deepEqual(asked(s), [2, 2, 1, 1]);
});

test('LCH-310 넘기는 사이 후보 판이 바뀌면(invalid-cursor) 앞 판과 섞지 않고 첫 쪽부터 다시 읽는다', async (t) => {
  const s = await openInvestigations(t, { [`GET ${CLUSTERS}`]: (req) => (req.query.includes('cursor=') ? status(400, 'invalid-cursor') : page([cluster(1)], 'c2'))() });
  await s.click(s.button(/후보 묶음 더 보기/));
  await s.until(() => s.text().includes('처음부터 다시 불러왔습니다'), '알림');
  assert.deepEqual(s.server.calls.filter((c) => c.path === CLUSTERS).map((c) => c.query.includes('cursor=')), [false, true, false]);
});

test('LCH-310 사건 만들기는 사유를 고른 뒤에만 한 번 보내고, 끝나면 만든 사건의 작업대로 간다', async (t) => {
  const sending = held(ok({ caseId: 'case-new' }));
  const s = await openInvestigations(t, { [`POST ${CASES}`]: sending });
  await s.click(s.button('사건 만들기'));
  await s.click(s.button('사건을 만들고 조사를 시작합니다'));
  assert.match(s.alerts(), /사유 범주를 골라 주세요/);
  await s.change(dialog(s).querySelector('select'), 'MACRO_BOT');
  await s.click(s.button('사건을 만들고 조사를 시작합니다'));
  assert.equal(s.button('만드는 중…').props.disabled, true);
  sending.release();
  await s.until(() => s.where() === '/investigations/case-new', '이동');
  assert.deepEqual(posted(s, CASES).map((c) => JSON.parse(c.body)), [{ clusterId: 'cl-1', reasonCategory: 'MACRO_BOT' }]);
});

test('SCR-070 다른 조사관이 먼저 만든 묶음(409)이면 창을 두고 그 사건으로 가는 길을 준다', async (t) => {
  const s = await openInvestigations(t, { [`POST ${CASES}`]: status(409, 'fraud-case-exists'), [`GET ${CLUSTERS}/cl-1`]: ok(cluster(1, { caseId: 'case-old' })) });
  await s.click(s.button('사건 만들기'));
  await s.change(dialog(s).querySelector('select'), 'MACRO_BOT');
  await s.click(s.button('사건을 만들고 조사를 시작합니다'));
  await s.until(() => textOf(dialog(s)).includes('사건 열기'), '길');
  assert.match(textOf(dialog(s)), /이미 있습니다/);
  assert.equal(dialog(s).querySelector('a').getAttribute('href'), '/investigations/case-old');
});

test('LCH-310 사건 만들기의 답을 듣지 못하면 창 안에 처리됐는지 모른다고 알리고 다시 읽는다', async (t) => {
  const s = await openInvestigations(t, { [`POST ${CASES}`]: offline });
  await s.click(s.button('사건 만들기'));
  await s.change(dialog(s).querySelector('select'), 'MACRO_BOT');
  await s.click(s.button('사건을 만들고 조사를 시작합니다'));
  await s.until(() => s.alerts().includes('처리되었는지 알 수 없습니다'), '모름 알림');
  assert.equal(dialog(s).querySelector('select').value, 'MACRO_BOT');
  assert.deepEqual(asked(s), [2, 2, 2, 2]);
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);

/** 도우미의 화면 요소에는 canvas 그리기와 자리 재기가 없어 이 시험에서만 채운다. drawn에는 canvas에 그린 비트맵이 쌓인다 */
function withCanvas(t, s) {
  const drawn = [];
  const proto = s.tree().constructor.prototype;
  const rect = proto.getBoundingClientRect;
  proto.getContext = () => ({ drawImage: (bitmap) => drawn.push(bitmap) });
  // 실제 화면처럼 그림을 감싼 칸이 그림보다 넓다. 가릴 자리는 칸이 아니라 그림에 대한 비율이어야 한다
  proto.getBoundingClientRect = function () {
    return { left: 10, top: 20, width: this.tag === 'canvas' ? 100 : 600, height: 50 };
  };
  globalThis.createImageBitmap = async () => ({ width: 200, height: 100, close() {} });
  t.after(() => {
    delete proto.getContext;
    proto.getBoundingClientRect = rect;
    delete globalThis.createImageBitmap;
  });
  return drawn;
}

async function drag(s, from, to) {
  const box = () => s.all((n) => n.getAttribute('class') === 'fraud-capture')[0];
  const at = ([clientX, clientY]) => ({ clientX, clientY, currentTarget: box() });
  box().props.onPointerDown(at(from));
  s.tree();
  box().props.onPointerMove(at(to));
  s.tree();
  box().props.onPointerUp(at(to));
  await s.settle();
}
const masks = (s) => s.all((n) => n.getAttribute('class') === 'fraud-mask').map((n) => n.props.style);
const attach = async (s, name = 'a.png') => {
  await s.attach(field(s, '화면 캡처'), new File([PNG], name, { type: 'image/png' }));
  await s.settle();
};
const checkAll = async (s) => {
  const boxes = () => s.all((n) => n.tag === 'input' && n.getAttribute('type') === 'checkbox');
  for (let i = 0; i < boxes().length; i += 1) await s.check(boxes()[i]);
};
const chooseManual = (s) => s.change(s.all((n) => n.tag === 'label' && textOf(n) === '직접 찾음')[0].querySelector('input'), 'on');

test('SCR-070 그린 가릴 자리는 미리보기에 남고 하나씩 지울 수 있으며, 다른 캡처를 고르면 앞 캡처의 자리가 남지 않는다', async (t) => {
  const s = await openInvestigations(t);
  const drawn = withCanvas(t, s);
  await attach(s);
  assert.equal(drawn.length, 1);
  await drag(s, [20, 30], [60, 55]);
  for (const [label, v] of [['왼쪽(%)', '50'], ['위(%)', '50'], ['너비(%)', '25'], ['높이(%)', '25']]) await s.change(field(s, label), v);
  await s.click(s.button('상자 더하기'));
  assert.deepEqual(masks(s), [{ left: '10%', top: '20%', width: '40%', height: '50%' }, { left: '50%', top: '50%', width: '25%', height: '25%' }]);
  await s.click(s.button('1번 상자 지우기'));
  assert.deepEqual(masks(s).map((m) => m.left), ['50%']);
  await attach(s, 'b.png');
  assert.deepEqual(masks(s), []);
});

test('LCH-310 게시물 등록은 KST 시각과 가릴 자리를 multipart로 한 번 보내고, 끝나면 모든 칸을 비운다', async (t) => {
  const s = await openInvestigations(t, { [`POST ${POSTS}`]: ok({}) });
  withCanvas(t, s);
  await s.change(field(s, '게시물 주소'), 'https://market.example/1');
  await s.change(field(s, '수집 시각'), '2026-12-20T10:00');
  await s.change(field(s, '게시 시각'), '2026-12-19T09:30');
  await s.change(s.all((n) => n.getAttribute('aria-label') === '신고가 접수된 CS 처리함 건')[0], `https://ops.example/cs/inbox/${REPORT}`);
  await s.change(field(s, '게시물이 말하는 좌석'), 'A구역 3열 14번');
  await attach(s);
  await drag(s, [20, 30], [60, 55]);
  assert.equal(s.button('게시물 등록').props.disabled, true);
  await checkAll(s);
  await s.click(s.button('게시물 등록'));
  await s.until(() => s.text().includes('게시물을 등록했습니다'), '등록');
  // 서버가 읽는 방식 그대로 multipart를 풀어 본다(evidence-multipart.ts). 쿠키 인증 쓰기라 X-Requested-With가 없으면 400이다
  const [sent, ...rest] = posted(s, POSTS);
  assert.equal(rest.length, 0);
  assert.ok(sent.headers['x-requested-with']);
  assert.ok(sent.headers['idempotency-key']);
  const form = await new Response(sent.body, { headers: { 'content-type': sent.headers['content-type'] } }).formData();
  assert.deepEqual(Object.fromEntries([...form].filter(([k]) => k !== 'capture')), { eventId: E, url: 'https://market.example/1', capturedAt: '2026-12-20T01:00:00.000Z', postedAt: '2026-12-19T00:30:00.000Z', source: 'REPORT', reportCaseId: REPORT, claimedSeats: 'A구역 3열 14번', maskRegions: '{"x":0.1,"y":0.2,"w":0.4,"h":0.5}' });
  assert.deepEqual([form.get('capture').name, new Uint8Array(await form.get('capture').arrayBuffer())], ['a.png', PNG]);
  assert.deepEqual(['게시물 주소', '수집 시각', '게시 시각', '게시물이 말하는 좌석'].map((l) => field(s, l).value), ['', '', '', '']);
  assert.deepEqual([masks(s), s.button('게시물 등록').props.disabled], [[], true]);
});

test('SCR-070 수집 시각이 비면 지금으로 채워 보내지 않고 묻는다. 신고 건이 아니라고 거절되면 그 까닭을 단추 옆에 알리고 적은 것을 남긴다', async (t) => {
  const s = await openInvestigations(t, { [`POST ${POSTS}`]: status(422, 'external-post-source-invalid') });
  withCanvas(t, s);
  await s.change(field(s, '게시물 주소'), 'https://market.example/1');
  await chooseManual(s);
  await attach(s);
  await checkAll(s);
  await s.click(s.button('게시물 등록'));
  assert.match(s.alerts(), /수집 시각을 적어 주세요/);
  assert.equal(posted(s, POSTS).length, 0);
  await s.click(s.button('지금'));
  await s.click(s.button('게시물 등록'));
  await s.until(() => s.alerts().includes('외부 되팔이 게시물 신고'), '거절');
  assert.equal(field(s, '게시물 주소').value, 'https://market.example/1');
});

test('LCH-310 등록한 게시물은 게시 시각과 출처를 보이고, 가린 사본은 누를 때만 받아 canvas에 그린다', async (t) => {
  const post = { postId: 'post-1', url: 'https://market.example/1', source: 'MANUAL', scanStatus: 'CLEAN', viewAvailable: true, matchedTicketCount: 2, capturedAt: '2026-12-20T01:00:00.000Z', postedAt: '2026-12-19T00:30:00.000Z' };
  const CAPTURE = `${POSTS}/post-1/capture`;
  const s = await openInvestigations(t, { [`GET ${POSTS}`]: page([post]), [`GET ${CAPTURE}`]: () => new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } }) });
  const drawn = withCanvas(t, s);
  assert.match(s.text(), /market\.example\/1[^]*직접 찾음[^]*위협 없음[^]*맞은 티켓 2장[^]*12\/20\(일\) 10:00 KST 수집 · 12\/19\(토\) 09:30 KST 게시/);
  assert.equal(s.server.count('GET', CAPTURE), 0);
  await s.click(s.button('가린 사본 보기'));
  await s.until(() => drawn.length === 1, '사본');
  assert.equal(s.all((n) => n.getAttribute('aria-label') === '게시물 보기용 사본')[0].tag, 'canvas');
});

test('SCR-070 휴대폰에서는 보기만 한다: 사건 만들기와 게시물 등록 자리에 안내를 둔다(d5 §3.9)', async (t) => {
  const s = await openInvestigations(t, { [`GET ${CASES}`]: page([fraudCase()]) }, { wide: false });
  for (const name of ['사건 만들기', '게시물 등록']) assert.equal(s.buttons(name).length, 0, name);
  assert.match(s.text(), /사건 만들기는 태블릿이나 데스크톱에서 합니다[^]*외부 게시물 등록은 태블릿이나 데스크톱에서 합니다/);
  assert.equal(s.all((n) => n.tag === 'table').length, 0);
});

test('LCH-310 조사관 지정이 없으면(403) 안내와 대시보드 링크만 보인다', async (t) => {
  const s = await openInvestigations(t, Object.fromEntries([OVERVIEW, CLUSTERS, CASES, POSTS].map((p) => [`GET ${p}`, status(403, 'investigator-required')])));
  assert.match(s.alerts(), /이 화면을 볼 권한이 없습니다[^]*가명정보 취급자 지정이 함께 있으면 열 수 없습니다/);
  assert.deepEqual(s.all((n) => n.tag === 'a').map((n) => [n.getAttribute('href'), textOf(n)]), [['/dashboard', '대시보드로 가기']]);
});
