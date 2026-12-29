// SCR-067 표본 판정을 눌러 보는 시험(FR-049, BOT-080): 멱등 키, 표본·종류가 바뀔 때의 입력, 거절과 끊김. 진짜 연결 화면을 열고 서버 대역이 받은 요청을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, offline, ok, openConsolePage, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const EVENT_ID = '00000000-0000-7000-8000-0000000000e1';
const EVENT = `/v1/ops/events/${EVENT_ID}`;
const PROGRESS = `GET ${EVENT}/bot-review`;
const SAMPLES = `GET ${EVENT}/bot-review-samples`;
const judgeOf = (id) => `POST /v1/ops/bot-review-samples/${id}/judgement`;
const sampleOf = (id) => ({ sampleId: id, sessionRef: `세션-${id}`, status: 'PENDING', riskBand: null, behaviorSummaryBand: null, timeline: [{ step: 'ENTRY', at: '2026-12-20T00:00:00.000Z' }], evidenceAvailable: [] });

/** 판정을 받으면 그 표본을 목록에서 빼는 서버 */
function reviewServer(routes = {}) {
  let waiting = ['s1', 's2'];
  const record = (id) => (req) => {
    waiting = waiting.filter((x) => x !== id);
    return ok({ sampleId: id, verdict: JSON.parse(req.body).verdict })();
  };
  const server = serverOf({
    'GET /v1/ops/events': ok({ items: [{ eventId: EVENT_ID, title: 'LUMEN 콘서트', status: 'SCHEDULED', openAt: '2026-12-01T11:00:00Z', saleEndsAt: '2026-12-27T09:00:00Z', startsAt: '2026-12-28T09:00:00Z' }], hasMore: false }),
    [PROGRESS]: () => ok({ eventId: 'ev-1', reviewedCount: 2 - waiting.length, targetCount: 2, deadlineAt: '2027-01-20T00:00:00.000Z', r2DueAt: null, interim: null })(),
    [SAMPLES]: () => ok({ items: waiting.map(sampleOf) })(),
    [judgeOf('s1')]: record('s1'),
    [judgeOf('s2')]: record('s2'),
    ...routes,
  });
  return Object.assign(server, { record, take: (id) => (waiting = waiting.filter((x) => x !== id)) });
}
async function openReview(t, server) {
  const s = await openConsolePage(t, { server, module: 'pages/bot-review/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: `/bot-review?event=${EVENT_ID}` });
  await s.until(() => s.text().includes('세션-s1'), '첫 표본');
  return s;
}
const byId = (s, id) => s.all((n) => n.id === id)[0];
const choose = (s, sample, verdict) => s.check(byId(s, `judgement-${sample}-${verdict}`));
const chosen = (s) => s.all((n) => n.tag === 'input' && n.props.checked === true).map((n) => n.id);
const submit = (s) => s.button(/기록하고 다음 표본으로|기록하는 중/);
const sent = (s) => s.server.calls.filter((c) => c.method === 'POST');
const keys = (s) => sent(s).map((c) => c.headers['idempotency-key']);
const notice = (s) => s.all((n) => n.props.className === 'toast').map(textOf).join();

test('FR-049 판정과 근거를 한 번 보내고, 다음 표본은 고른 것 없이 새 키로 보낸다', async (t) => {
  const s = await openReview(t, reviewServer());
  assert.equal(submit(s).props.disabled, true);
  await choose(s, 's1', 'BOT');
  assert.match(s.described(submit(s)), /근거를 하나 이상/);
  await s.check(byId(s, 'evidence-POST_LABEL'));
  await s.click(submit(s));
  await s.until(() => s.text().includes('세션-s2'), '다음 표본');
  assert.deepEqual(chosen(s), []);
  assert.match(notice(s), /봇으로 기록했습니다/);
  await choose(s, 's2', 'HUMAN');
  await s.click(submit(s));
  await s.until(() => s.text().includes('표본 검토를 마쳤습니다'), '끝');
  assert.deepEqual(sent(s).map((c) => JSON.parse(c.body)), [{ verdict: 'BOT', evidenceKinds: ['POST_LABEL'] }, { verdict: 'HUMAN' }]);
  assert.equal(new Set(keys(s)).size, 2);
});

test('FR-049 봇에서 다른 판정으로 바꾸면 고른 근거를 버린다', async (t) => {
  const s = await openReview(t, reviewServer());
  await choose(s, 's1', 'BOT');
  await s.check(byId(s, 'evidence-OTHER'));
  await choose(s, 's1', 'UNDECIDED');
  await s.click(submit(s));
  assert.deepEqual(sent(s).map((c) => JSON.parse(c.body)), [{ verdict: 'UNDECIDED' }]);
});

for (const [name, answer] of [['503', status(503, 'unavailable')], ['끊김', offline], ['다른 검토자가 판정 중', status(409, 'bot-review-claim-in-progress')]]) {
  test(`FR-049 ${name} 뒤 다시 누르면 고른 판정 그대로 같은 멱등 키로 보낸다`, async (t) => {
    const s = await openReview(t, reviewServer({ [judgeOf('s1')]: answer }));
    await choose(s, 's1', 'HUMAN');
    await s.click(submit(s));
    await s.until(() => notice(s) !== '', '알림');
    assert.deepEqual(chosen(s), ['judgement-s1-HUMAN']);
    // 끊기면 API 클라이언트도 같은 요청을 몇 번 다시 보낸다
    const before = sent(s).length;
    s.server.routes[judgeOf('s1')] = s.server.record('s1');
    await s.click(submit(s));
    await s.until(() => s.text().includes('세션-s2'), '다음 표본');
    assert.equal(sent(s).length, before + 1);
    assert.equal(new Set(keys(s)).size, 1);
  });
}

test('FR-049 거절(422)의 키는 버리고, 이미 기록한 표본(409)이면 목록을 다시 읽어 다음 표본을 빈 채로 연다', async (t) => {
  const server = reviewServer({ [judgeOf('s1')]: status(422, 'evidence-required') });
  const s = await openReview(t, server);
  await choose(s, 's1', 'HUMAN');
  await s.click(submit(s));
  s.server.routes[judgeOf('s1')] = () => (server.take('s1'), status(409, 'already-recorded')());
  await s.click(submit(s));
  await s.until(() => s.text().includes('세션-s2'), '다음 표본');
  assert.notEqual(keys(s)[0], keys(s)[1]);
  assert.deepEqual(chosen(s), []);
  assert.match(notice(s), /이미 기록한 표본/);
});

test('FR-049 새로 고침으로 첫 표본이 바뀌거나 표본 종류를 바꾸면 고른 판정이 남지 않는다', async (t) => {
  const server = reviewServer();
  const s = await openReview(t, server);
  await choose(s, 's1', 'HUMAN');
  server.take('s1');
  await s.click(s.button('새로 고침'));
  await s.until(() => s.text().includes('세션-s2'), '둘째 표본');
  assert.deepEqual(chosen(s), []);
  await choose(s, 's2', 'HUMAN');
  await s.click(s.button('출시 뒤 사람 기준'));
  await s.until(() => s.text().includes('세션-s2'), '같은 표본');
  assert.deepEqual(chosen(s), []);
  // 두 종류를 다 읽어 둔 뒤에는 읽는 중 화면을 거치지 않고 바로 바뀐다
  await choose(s, 's2', 'HUMAN');
  await s.click(s.button('통과 세션 표본'));
  assert.deepEqual(chosen(s), []);
});

test('FR-049 보내는 동안에는 판정·기록·새로 고침이 모두 꺼져 한 번만 보낸다', async (t) => {
  const answer = held(status(503, 'unavailable'));
  const s = await openReview(t, reviewServer({ [judgeOf('s1')]: answer }));
  await choose(s, 's1', 'HUMAN');
  await s.click(submit(s));
  await s.click(submit(s));
  assert.deepEqual([submit(s), byId(s, 'judgement-s1-BOT'), s.button('새로 고침')].map((n) => n.props.disabled), [true, true, true]);
  assert.equal(sent(s).length, 1);
  answer.release();
  await s.until(() => submit(s).props.disabled === false, '다시 누를 수 있음');
});

test('FR-049 보내다 기한 지남(410)·권한 없음(403)을 알면 그 화면으로 바뀐다', async (t) => {
  const s = await openReview(t, reviewServer({ [judgeOf('s1')]: status(410, 'gone') }));
  await choose(s, 's1', 'HUMAN');
  await s.click(submit(s));
  await s.until(() => s.alerts().includes('검토 기한이 지났습니다'), '기한 지남');
  assert.ok(!s.text().includes('세션-s1'));
  // 종류를 바꾸면 다시 검토할 수 있다
  await s.click(s.button('출시 뒤 사람 기준'));
  await s.until(() => s.text().includes('세션-s1'), '다른 종류');
  s.server.routes[judgeOf('s1')] = status(403, 'forbidden');
  await choose(s, 's1', 'HUMAN');
  await s.click(submit(s));
  await s.until(() => !s.text().includes('새로 고침'), '권한 안내');
});

test('FR-049 표본을 읽지 못하면 까닭을 알리고 [다시 시도]로 둘을 다시 읽는다', async (t) => {
  const s = await openReview(t, reviewServer());
  s.server.routes[SAMPLES] = status(400, 'bad-request');
  await s.click(s.button('새로 고침'));
  await s.until(() => s.alerts().includes('표본을 불러오지 못했습니다'), '오류');
  s.server.routes[SAMPLES] = ok({ items: [sampleOf('s1')] });
  await s.click(s.button('다시 시도'));
  await s.until(() => s.text().includes('세션-s1'), '다시 읽기');
});

test('BOT-080 앞 종류에 보낸 판정의 늦은 410이 옮겨 간 종류를 기한 지남으로 만들지 않는다', async (t) => {
  const answer = held(status(410, 'gone'));
  const s = await openReview(t, reviewServer({ [judgeOf('s1')]: answer }));
  await choose(s, 's1', 'HUMAN');
  await s.click(submit(s));
  await s.click(s.button('출시 뒤 사람 기준'));
  await s.until(() => s.text().includes('세션-s1'), '다른 종류');
  answer.release();
  await s.settle();
  assert.ok(!s.alerts().includes('검토 기한이 지났습니다'));
});

test('SCR-067 ① 회차를 고르지 않았으면 주소를 고치라고 하지 않고 목록에서 고르게 하며, 고르면 그 회차의 표본을 읽는다', async (t) => {
  // 앞 시험이 고른 회차를 화면끼리 이어 쓰는 저장소가 기억한다
  const { setLiveEvent } = await import('../../../shared/api/live/index.ts');
  setLiveEvent(null);
  const s = await openConsolePage(t, { server: reviewServer(), module: 'pages/bot-review/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: '/bot-review' });
  await s.until(() => s.buttons(/LUMEN 콘서트/).length > 0, '회차 목록');
  assert.doesNotMatch(s.text(), /\?event=|회차 ID/);
  assert.equal(s.server.count('GET', `${EVENT}/bot-review`), 0);
  for (const name of ['통과 세션 표본', '출시 뒤 사람 기준', '새로 고침']) assert.equal(s.buttons(name).length, 0, `회차를 고르기 전에 [${name}]이 보인다`);
  await s.click(s.button(/LUMEN 콘서트/));
  await s.until(() => s.text().includes('세션-s1'), '표본');
  assert.ok(s.text().includes('LUMEN 콘서트 · 12/28(월) 18:00 KST'));
  assert.equal(s.buttons('출시 뒤 사람 기준').length, 1);
  assert.doesNotMatch(s.text(), new RegExp(EVENT_ID));
});
