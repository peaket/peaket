// SCR-070 부정 거래 조사의 읽기와 쓰기(FE-T50, LCH-310, ADR-0600). 진짜 연결 화면을 열고 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, offline, ok, openConsolePage, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const E = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const OVERVIEW = `/v1/ops/events/${E}/fraud-overview`;
const CLUSTERS = '/v1/ops/fraud-clusters';
const CASES = '/v1/ops/fraud-cases';
const POSTS = '/v1/ops/external-posts';
const page = (items, nextCursor = null) => ok({ items, nextCursor });
const cluster = (n) => ({ clusterId: `cl-${n}`, accountCount: n, ticketCount: n, scoreBand: 'HIGH', signals: [] });
const openInvestigations = async (t, routes = {}) => {
  const server = serverOf({ [`GET ${OVERVIEW}`]: ok({ eventId: E, summary: {} }), [`GET ${CLUSTERS}`]: page([cluster(1)]), [`GET ${CASES}`]: page([]), [`GET ${POSTS}`]: page([]), ...routes });
  const s = await openConsolePage(t, { server, module: 'pages/investigations/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: `/investigations?event=${E}` });
  await s.until(() => !s.text().includes('불러오는 중입니다'), '읽기');
  return s;
};
const asked = (s) => [OVERVIEW, CLUSTERS, CASES, POSTS].map((path) => s.server.count('GET', path));

test('FE-T50 사건의 상태 거르기를 바꾸면 사건 목록만 다시 읽는다(전에는 넷을 모두 다시 읽었다)', async (t) => {
  const s = await openInvestigations(t);
  assert.deepEqual(asked(s), [1, 1, 1, 1]);
  await s.change(s.all((n) => n.getAttribute('aria-label') === '사건 상태')[0], 'INVESTIGATING');
  await s.settle();
  assert.deepEqual(asked(s), [1, 1, 2, 1]);
  assert.match(s.server.calls.filter((c) => c.path === CASES).at(-1).query, /INVESTIGATING/);
});

test('LCH-310 게시물 저장소가 없으면(404) 나머지는 그리고 등록만 막는다', async (t) => {
  const s = await openInvestigations(t, { [`GET ${POSTS}`]: status(404, 'not-found') });
  assert.ok(s.text().includes('게시물 증거 저장소가 연결되지 않아'));
  assert.equal(s.alerts(), '');
});

test('LCH-310 넘기는 사이 후보 판이 바뀌면(invalid-cursor) 앞 판과 섞지 않고 첫 쪽부터 다시 읽는다', async (t) => {
  const s = await openInvestigations(t, { [`GET ${CLUSTERS}`]: (req) => (req.query.includes('cursor=') ? status(400, 'invalid-cursor') : page([cluster(1)], 'c2'))() });
  await s.click(s.button(/후보 묶음 더 보기/));
  await s.until(() => s.text().includes('목록이 새로 바뀌어 처음부터 다시 불러왔습니다'), '알림');
  assert.deepEqual(s.server.calls.filter((c) => c.path === CLUSTERS).map((c) => c.query.includes('cursor=')), [false, true, false]);
});

const labeled = (s, label) => s.all((n) => n.getAttribute('aria-label') === label)[0];
const dialogs = (s) => s.all((n) => n.getAttribute('role') === 'dialog');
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
  const box = s.all((n) => n.getAttribute('class') === 'capture-preview')[0];
  const at = ([clientX, clientY]) => ({ clientX, clientY, currentTarget: box });
  box.props.onPointerDown(at(from));
  s.tree();
  s.all((n) => n.getAttribute('class') === 'capture-preview')[0].props.onPointerMove(at(to));
  s.tree();
  s.all((n) => n.getAttribute('class') === 'capture-preview')[0].props.onPointerUp(at(to));
  await s.settle();
}

test('LCH-310 사건 만들기는 사유를 고른 뒤에만 한 번 보내고, 보내는 동안 단추를 막고, 끝나면 닫고 다시 읽는다', async (t) => {
  const sending = held(ok({}));
  const s = await openInvestigations(t, { [`POST ${CASES}`]: sending });
  await s.click(s.button('사건 만들기'));
  assert.equal(s.button('사건을 만들고 조사를 시작합니다').props.disabled, true);
  await s.change(dialogs(s)[0].querySelector('select'), 'MACRO_BOT');
  await s.click(s.button('사건을 만들고 조사를 시작합니다'));
  for (const name of ['사건을 만들고 조사를 시작합니다', '닫기', '게시물 등록']) assert.equal(s.button(name).props.disabled, true, name);
  sending.release();
  await s.until(() => dialogs(s).length === 0, '닫기');
  await s.settle();
  assert.deepEqual(s.server.calls.filter((c) => c.method === 'POST').map((c) => JSON.parse(c.body)), [{ clusterId: 'cl-1', reasonCategory: 'MACRO_BOT' }]);
  assert.deepEqual(asked(s), [2, 2, 2, 2]);
  await s.click(s.button('사건 만들기'));
  assert.equal(dialogs(s)[0].querySelector('select').value, '', '앞에 고른 사유가 남지 않는다');
});

test('LCH-310 사건 만들기의 답을 듣지 못하면 처리됐는지 모른다고 알리고 다시 읽는다', async (t) => {
  const s = await openInvestigations(t, { [`POST ${CASES}`]: offline });
  await s.click(s.button('사건 만들기'));
  await s.change(dialogs(s)[0].querySelector('select'), 'MACRO_BOT');
  await s.click(s.button('사건을 만들고 조사를 시작합니다'));
  await s.until(() => s.alerts().includes('처리되었는지 알 수 없습니다'), '모름 알림');
  await s.until(() => dialogs(s).length === 0, '닫기');
  assert.deepEqual(asked(s), [2, 2, 2, 2]);
});

test('LCH-310 후보 찾기를 다시 돌리면 멱등 키를 싣고 다시 읽는다', async (t) => {
  const RUN = `/v1/ops/events/${E}/fraud-cluster-runs`;
  const s = await openInvestigations(t, { [`GET ${OVERVIEW}`]: ok({ eventId: E, summary: {}, rerunAllowed: true, latestRun: { status: 'FAILED', autoRetriesLeft: 0 }, snapshot: { version: 1 } }), [`POST ${RUN}`]: ok({}) });
  await s.click(s.button('다시 돌리기'));
  const [sent] = s.server.calls.filter((c) => c.method === 'POST');
  assert.equal(sent?.path, RUN);
  assert.ok(sent.headers['idempotency-key']);
  assert.deepEqual(asked(s), [2, 2, 2, 2]);
});

test('LCH-310 가릴 자리는 끌거나 적어 더하고, 게시물 등록은 한 번 보낸 뒤 캡처·가릴 자리·확인 칸을 비운다', async (t) => {
  const s = await openInvestigations(t, { [`POST ${POSTS}`]: ok({}) });
  const drawn = withCanvas(t, s);
  await s.change(labeled(s, '게시물 주소'), 'https://market.example/1');
  await s.change(labeled(s, '수집 시각'), '2026-12-20T10:00');
  await s.attach(labeled(s, '캡처 파일'), new File([PNG], 'a.png', { type: 'image/png' }));
  assert.equal(drawn.length, 1);
  await drag(s, [20, 30], [60, 55]);
  for (const [k, v] of Object.entries({ x: '0.5', y: '0.5', w: '0.25', h: '0.25' })) await s.change(labeled(s, `가림 ${k}`), v);
  await s.click(s.button('좌표로 가리기'));
  assert.ok(s.text().includes('가린 자리 2개'));
  assert.equal(s.button('게시물 등록').props.disabled, true);
  for (const box of s.all((n) => n.tag === 'input' && n.getAttribute('type') === 'checkbox')) await s.check(box);
  await s.click(s.button('게시물 등록'));
  assert.deepEqual(s.server.writes(), [`POST ${POSTS}`]);
  // 서버가 읽는 방식 그대로 multipart를 풀어 본다(evidence-multipart.ts). 쿠키 인증 쓰기라 X-Requested-With가 없으면 400이다
  const sent = s.server.calls.find((c) => c.method === 'POST');
  assert.ok(sent.headers['x-requested-with']);
  assert.ok(sent.headers['idempotency-key']);
  const form = await new Response(sent.body, { headers: { 'content-type': sent.headers['content-type'] } }).formData();
  assert.deepEqual([...form.keys()].sort(), ['capture', 'capturedAt', 'eventId', 'maskRegions', 'maskRegions', 'source', 'url']);
  assert.deepEqual([form.get('eventId'), form.get('url'), form.get('source')], [E, 'https://market.example/1', 'MANUAL']);
  assert.equal(form.get('capturedAt'), new Date('2026-12-20T10:00').toISOString());
  assert.deepEqual(form.getAll('maskRegions').map((v) => JSON.parse(v)), [{ x: 0.1, y: 0.2, w: 0.4, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.25, h: 0.25 }]);
  assert.deepEqual([form.get('capture').name, form.get('capture').type], ['a.png', 'image/png']);
  assert.deepEqual(new Uint8Array(await form.get('capture').arrayBuffer()), PNG);
  assert.ok(s.text().includes('가린 자리 0개'));
  assert.equal(labeled(s, '게시물 주소').value, '');
  assert.equal(labeled(s, '캡처 미리보기'), undefined);
  assert.equal(s.button('게시물 등록').props.disabled, true);
});

test('LCH-310 게시물 등록이 거절되면 까닭을 알리고 적은 것과 캡처를 남긴다', async (t) => {
  const s = await openInvestigations(t, { [`POST ${POSTS}`]: status(422, 'invalid') });
  withCanvas(t, s);
  await s.change(labeled(s, '게시물 주소'), 'https://market.example/1');
  await s.change(labeled(s, '수집 시각'), '2026-12-20T10:00');
  await s.attach(labeled(s, '캡처 파일'), new File([PNG], 'a.png', { type: 'image/png' }));
  for (const box of s.all((n) => n.tag === 'input' && n.getAttribute('type') === 'checkbox')) await s.check(box);
  await s.click(s.button('게시물 등록'));
  assert.notEqual(s.alerts(), '');
  assert.equal(labeled(s, '게시물 주소').value, 'https://market.example/1');
  assert.ok(labeled(s, '캡처 미리보기'));
  assert.equal(s.button('게시물 등록').props.disabled, false);
});

test('LCH-310 [보기]를 누르면 서버가 준 보기용 사본을 canvas에 그린다(CSP가 blob: 이미지를 막는다)', async (t) => {
  const post = { postId: 'post-1', url: 'https://market.example/1', scanStatus: 'CLEAN', viewAvailable: true, matchedTicketCount: 0 };
  const s = await openInvestigations(t, { [`GET ${POSTS}`]: page([post]), [`GET ${POSTS}/post-1/capture`]: () => new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } }) });
  const drawn = withCanvas(t, s);
  await s.click(s.button('보기'));
  await s.until(() => labeled(s, '게시물 보기용 사본'), '사본');
  assert.equal(drawn.length, 1);
  assert.equal(labeled(s, '게시물 보기용 사본').tag, 'canvas');
  assert.equal(s.all((n) => n.tag === 'img').length, 0);
});

const OTHER = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e02';
test('LCH-310 다른 회차를 여는 동안 화면이 바뀌어도 쓰던 게시물이 남고 미리보기를 다시 그린다', async (t) => {
  const s = await openInvestigations(t);
  const drawn = withCanvas(t, s);
  await s.change(labeled(s, '게시물 주소'), 'https://market.example/1');
  await s.attach(labeled(s, '캡처 파일'), new File([PNG], 'a.png', { type: 'image/png' }));
  const reading = held(ok({ eventId: OTHER, summary: {} }));
  s.server.routes[`GET /v1/ops/events/${OTHER}/fraud-overview`] = reading;
  await s.change(labeled(s, '회차 ID'), OTHER);
  await s.click(s.button('회차 열기'));
  assert.equal(s.text(), '불러오는 중입니다');
  reading.release();
  await s.until(() => s.text().includes('외부 게시물'), '다른 회차');
  await s.settle();
  assert.equal(labeled(s, '게시물 주소').value, 'https://market.example/1');
  assert.ok(labeled(s, '캡처 미리보기'));
  assert.equal(drawn.length, 2);
});

test('SCR-070 꼴이 틀린 회차 ID는 열지 않고 까닭을 알린다', async (t) => {
  const s = await openInvestigations(t);
  await s.change(labeled(s, '회차 ID'), '아무 글');
  await s.click(s.button('회차 열기'));
  assert.ok(s.alerts().includes('회차 ID 모양이 맞지 않습니다'));
  assert.deepEqual(asked(s), [1, 1, 1, 1]);
});

test('LCH-310 조사관 지정이 없으면(403) 안내와 대시보드 링크만 보인다', async (t) => {
  const s = await openInvestigations(t, { [`GET ${CASES}`]: status(403) });
  assert.ok(s.alerts().includes('이 화면을 볼 권한이 없습니다'));
  assert.deepEqual(s.all((n) => n.tag === 'a').map((n) => [n.getAttribute('href'), textOf(n)]), [['/dashboard', '대시보드로 가기']]);
});
