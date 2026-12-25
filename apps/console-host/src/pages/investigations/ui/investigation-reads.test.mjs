// SCR-070 부정 거래 조사의 읽기(FE-T50, LCH-310, ADR-0600). 진짜 연결 화면을 열고 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, openConsolePage, serverOf, status } from '../../../shared/lib/test-render.mjs';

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
