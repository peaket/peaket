// 보전 표시 패널의 조회 횟수와 처리 뒤의 목록(FE-T50, V-T32, ADR-0586, ADR-0600). 조회마다 접속기록이 남아 저절로 다시 묻지 않는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, ok, openConsolePage, serverOf, status } from '../../shared/lib/test-render.mjs';
import { leaveAndReturn } from '../../shared/lib/test-focus.mjs';

const HOLDS = '/v1/ops/retention-holds';
const hold = (over = {}) => ({ holdId: 'h-1', targetKind: 'ORDER', targetId: 't-1', reason: 'DISPUTE', documentRef: '2026가합1', note: '소송 중', status: 'ACTIVE', createdBy: 'a', createdAt: '2026-12-25T00:00:00Z', overdue: false, releaseRequestedBy: null, releaseRequestedAt: null, releaseNote: null, releaseConfirmedBy: null, endedAt: null, ...over });
const page = (items, nextCursor = null) => ok({ items, nextCursor });
const openPanel = async (t, routes) => {
  const server = serverOf({ 'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role: 'commander', displayName: '민호', designations: [] }), ...routes });
  const s = await openConsolePage(t, { server, module: 'pages/compliance/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: '/compliance?tab=holds' });
  await s.until(() => !s.text().includes('불러오는 중') && s.server.count('GET', HOLDS) > 0, '보전 표시');
  await s.settle();
  return s;
};

test('V-T32 보전 화면 ⑥ 열 때 1번만 묻고, 창으로 돌아와도 다시 묻지 않으며, 풀기를 요청하면 목록을 다시 읽는다', async (t) => {
  const s = await openPanel(t, { [`GET ${HOLDS}`]: page([hold()]) });
  await leaveAndReturn(s);
  assert.equal(s.server.count('GET', HOLDS), 1);
  assert.equal(s.server.calls.filter((c) => c.path.startsWith('/v1/ops/compliance')).length, 0, '법정 조치의 다른 목록을 불렀다');
  s.server.routes[`POST ${HOLDS}/h-1/release-requests`] = done(200, hold());
  s.server.routes[`GET ${HOLDS}`] = page([hold({ status: 'RELEASE_REQUESTED', releaseRequestedBy: 'admin-1', releaseNote: '판결 확정' })]);
  await s.change(s.all((n) => n.tag === 'input' && n.props.maxLength === 1000)[0], '판결 확정');
  await s.click(s.button('풀기 요청'));
  await s.until(() => s.text().includes('다른 commander나 CS 팀장이 확인하면 풀립니다'), '요청한 상태');
  assert.equal(s.server.count('GET', HOLDS), 2);
});

test('V-T32 보전 화면 ⑦ 읽지 못하면 걸린 표시가 없다고 하지 않고, 이어 받기만 실패하면 받은 표시는 남는다', async (t) => {
  const s = await openPanel(t, { [`GET ${HOLDS}`]: status(403) });
  assert.match(s.text(), /있는지 확인하지 못했습니다/);
  assert.doesNotMatch(s.text(), /걸린 표시가 없습니다/);
  assert.equal(s.buttons('보전 표시 걸기').length, 0);
  let isBroken = true;
  s.server.routes[`GET ${HOLDS}`] = (req) => (!req.query.includes('cursor=c2') ? page([hold()], 'c2')(req) : isBroken ? status(403)(req) : page([hold({ holdId: 'h-2', note: '둘째 표시' })])(req));
  await s.click(s.button('다시 불러오기'));
  await s.until(() => s.text().includes('소송 중'), '첫 쪽');
  await s.click(s.button('더 보기'));
  await s.until(() => s.text().includes('다음 표시를 불러오지 못했습니다'), '실패 안내');
  assert.match(s.text(), /소송 중/);
  isBroken = false;
  await s.click(s.button('다시 불러오기'));
  await s.until(() => s.text().includes('둘째 표시'), '둘째 쪽');
});

test('V-T32 보전 화면 ⑨ [ASVS v5.0.0-7.5.3] 풀기 확인은 다시 인증한 토큰을 그 요청의 머리에만 싣고, 인증하지 않으면 보내지 않는다', async (t) => {
  const waiting = hold({ status: 'RELEASE_REQUESTED', releaseRequestedBy: 'other', releaseNote: '판결 확정' });
  const s = await openPanel(t, { [`GET ${HOLDS}`]: page([waiting]) });
  const confirm = `POST ${HOLDS}/h-1/release-confirmations`;
  s.server.routes[confirm] = done(200, hold({ status: 'RELEASED' }));
  s.server.routes['POST /v1/ops/auth/reauthentications'] = done(200, { next: 'DONE', reauthToken: 'tok-1', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 });
  await s.click(s.button('풀기 확인'));
  await s.settle();
  assert.equal(s.server.count('POST', `${HOLDS}/h-1/release-confirmations`), 0, '인증 전에 보냈다');
  const inputs = s.all((n) => n.tag === 'input' && ['password', 'text'].includes(n.props.type ?? 'text'));
  const password = inputs.find((n) => n.props.type === 'password');
  const code = inputs.filter((n) => n !== password).at(-1);
  await s.change(password, 'pw');
  await s.change(code, '123456');
  s.server.routes[`GET ${HOLDS}`] = page([]);
  await s.click(s.button('확인하고 계속'));
  await s.until(() => s.text().includes('보전 표시를 풀었습니다'), '풀린 뒤');
  const [sent] = s.server.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/release-confirmations'));
  assert.equal(new Headers(sent.headers).get('x-reauth-token'), 'tok-1');
  assert.doesNotMatch(s.text(), /tok-1/);
});
