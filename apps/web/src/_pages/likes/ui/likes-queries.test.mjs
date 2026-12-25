// 관심 공연·알림 신청 화면이 서버 값 캐시로 읽고 고치는지 본다(FE-T50 웹 ⑤~⑩, SCR-054, docs/frontend.md §3.1.1, ADR-0600).
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, held, ok, open, status } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;

const EVENT = '0190f3a1-7c2e-7a00-8000-00000000e001';
const SUBSCRIPTION = `/v1/events/${EVENT}/subscriptions`;
const ROUTES = {
  'GET /v1/identity/me': ok({ nickname: '김피켓', identityVerified: true }),
  'GET /v1/wishes': ok({ items: [{ productionId: 'p-1', eventId: EVENT, title: '바다의 노래', saleStatus: 'ON_SALE' }], nextCursor: null }),
  'GET /v1/subscriptions': ok({ items: [{ eventId: EVENT, open: true, nightPush: false }], nextCursor: null }),
  [`GET /v1/events/${EVENT}`]: ok({ title: '숲의 노래', startsAt: '2026-12-31T10:00:00Z' }),
};
const openLikes = (t, routes = {}, initialTab = 'likes') =>
  open(t, {
    pathname: '/my/likes',
    server: fanServer({ ...ROUTES, ...routes }),
    screen: async () => {
      const { LikesLive } = await import('./LikesLive.tsx');
      return createElement(LikesLive, { initialTab });
    },
  });
const reads = (s, path) => s.server.count('GET', path);

test('FE-T50 웹 ⑤ 화면을 열면 찜·신청·회차 요약을 한 번씩 묻고, 창을 다시 봐도 더 묻지 않는다', async (t) => {
  const s = await openLikes(t);
  await s.until(() => s.text().includes('바다의 노래') && s.text().includes('알림 신청1'), '찜 목록과 알림 배지');
  await s.show(false);
  await s.show(true);
  assert.deepEqual([reads(s, '/v1/wishes'), reads(s, '/v1/subscriptions'), reads(s, `/v1/events/${EVENT}`)], [1, 1, 1]);
});

test('FE-T50 웹 ⑥ 찜을 해제해도 그 자리에서 다시 찜할 수 있게 카드가 남고 목록을 다시 묻지 않는다', async (t) => {
  const s = await openLikes(t, { 'DELETE /v1/productions/p-1/wish': status(204), 'PUT /v1/productions/p-1/wish': status(204) });
  await s.until(() => s.buttons('바다의 노래 찜 해제').length === 1, '찜한 공연');
  await s.click(s.button('바다의 노래 찜 해제'));
  await s.until(() => s.server.writes().length === 1, '해제 저장');
  await s.settle();
  await s.click(s.button('바다의 노래 다시 찜하기'));
  await s.until(() => s.server.writes().length === 2, '다시 찜 저장');
  assert.deepEqual(s.server.writes(), ['DELETE /v1/productions/p-1/wish', 'PUT /v1/productions/p-1/wish']);
  assert.equal(reads(s, '/v1/wishes'), 1);
});

test('FE-T50 웹 ⑦ 알림을 끄면 답을 기다리지 않고 카드가 빠지고, 서버가 거절하면 되돌아온다. 목록은 다시 묻지 않는다', async (t) => {
  const refused = held(status(422, 'invalid-body'));
  const s = await openLikes(t, { [`DELETE ${SUBSCRIPTION}`]: refused }, 'alerts');
  await s.until(() => s.text().includes('숲의 노래'), '신청한 알림');
  await s.click(s.buttons(/오픈 알림.*끄기|끄기/)[0]);
  assert.ok(!s.text().includes('숲의 노래'), '누르자마자 빠진다');
  refused.release();
  await s.until(() => s.text().includes('숲의 노래'), '되돌림');
  assert.equal(reads(s, '/v1/subscriptions'), 1);
});

test('FE-T50 웹 ⑧ 보내는 동안 다시 눌러도 요청은 하나다', async (t) => {
  const slow = held(status(204));
  const s = await openLikes(
    t,
    { [`DELETE ${SUBSCRIPTION}`]: slow, 'GET /v1/subscriptions': ok({ items: [{ eventId: EVENT, open: true, cancellation: true, cancellationStatus: 'ACTIVE' }], nextCursor: null }) },
    'alerts',
  );
  await s.until(() => s.buttons(/끄기/).length === 2, '두 신청');
  await s.click(s.buttons(/끄기/)[0]);
  await s.click(s.buttons(/끄기/)[0]);
  assert.equal(s.server.writes().length, 1);
  slow.release();
  await s.settle();
});

test('FE-T50 웹 ⑨ 다른 탭에서 계정이 바뀌면 앞 사람의 두 목록이 새 답을 기다리지 않고 사라진다', async (t) => {
  const s = await openLikes(t);
  await s.until(() => s.text().includes('바다의 노래') && s.text().includes('알림 신청1'), '앞 사람의 목록과 배지');
  const wishes = held(ok({ items: [], nextCursor: null }));
  const alerts = held(ok({ items: [], nextCursor: null }));
  Object.assign(s.server.routes, { 'GET /v1/wishes': wishes, 'GET /v1/subscriptions': alerts });
  const otherTab = new BroadcastChannel('peaket.session');
  t.after(() => otherTab.close());
  otherTab.postMessage('logout');
  await s.until(() => reads(s, '/v1/wishes') === 2 && reads(s, '/v1/subscriptions') === 2, '새로 묻기');
  assert.ok(!/바다의 노래|알림 신청1/.test(s.text()));
  wishes.release();
  alerts.release();
  await s.until(() => s.text().includes('관심 공연이 없습니다'), '새 사람의 목록');
});

test('FE-T50 웹 ⑩ 못 받은 찜 목록은 [다시 시도]로 다시 받는다', async (t) => {
  const s = await openLikes(t, { 'GET /v1/wishes': status(400, 'invalid-query') });
  await s.until(() => s.text().includes('찜한 공연을 불러오지 못했습니다'), '실패 안내');
  s.server.routes['GET /v1/wishes'] = ROUTES['GET /v1/wishes'];
  await s.click(s.button('다시 시도'));
  await s.until(() => s.text().includes('바다의 노래'), '찜한 공연');
});
