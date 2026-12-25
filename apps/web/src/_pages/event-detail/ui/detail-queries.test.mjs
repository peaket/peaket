// 공연 상세의 찜·알림·판매 자격이 서버 값 캐시로 읽는지 본다(FE-T50 웹 ㊳~㊶, SCR-002, docs/frontend.md §3.1.1, ADR-0600).
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, held, ok, open, status } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;

const EVENT = '0190f3a1-7c2e-7a00-8000-00000000e001';
const OTHER = '0190f3a1-7c2e-7a00-8000-00000000e002';
const ALERT = `/v1/events/${EVENT}/subscriptions`;
const ROUTES = {
  'GET /v1/wishes': ok({ items: [{ productionId: 'p-1' }], nextCursor: null }),
  'GET /v1/subscriptions': ({ query }) => ok({ items: query.includes(EVENT) ? [{ eventId: EVENT, open: true, cancellation: true, cancellationStatus: 'ENDED' }] : [], nextCursor: null })(),
};

const openDetail = (t, routes = {}, storage = {}) =>
  open(t, {
    pathname: `/events/${EVENT}`,
    storage,
    server: fanServer({ ...ROUTES, ...routes }),
    screen: async () => {
      const { DetailPersonalProvider, useDetailPersonal } = await import('./DetailPersonal.tsx');
      function Shown() {
        const p = useDetailPersonal();
        const button = (name, onClick) => createElement('button', { type: 'button', onClick }, name);
        return createElement(
          'div',
          null,
          createElement('output', null, `${p.status} 찜 ${p.wishKnown ? p.wished : '모름'} 알림 ${p.alertKnown ? p.alertOn : '모름'} 취소표 ${p.cancelOn}`),
          button('찜 바꾸기', () => void p.setWish(!p.wished)),
          button('알림 바꾸기', () => void p.setAlert(!p.alertOn)),
          button('취소표 바꾸기', () => void p.setCancel(!p.cancelOn)),
        );
      }
      function Page() {
        const [eventId, setEventId] = useState(EVENT);
        return createElement(
          'div',
          null,
          createElement('button', { type: 'button', onClick: () => setEventId(eventId === EVENT ? OTHER : EVENT) }, '회차 바꾸기'),
          createElement(DetailPersonalProvider, { eventId, productionId: 'p-1', loginHref: '/login' }, createElement(Shown)),
        );
      }
      return createElement(Page);
    },
  });
const shown = (s) => s.all((n) => n.tag === 'output')[0].children.join('');
const reads = (s, path) => s.server.count('GET', path);

test('FE-T50 웹 ㊳ 켜고 끈 값은 다시 묻지 않고 바뀌고, 회차를 바꿨다 돌아와도 남아 있다', async (t) => {
  const s = await openDetail(t, { [`DELETE ${ALERT}`]: status(204), [`POST ${ALERT}`]: status(204), 'DELETE /v1/productions/p-1/wish': status(204) });
  await s.until(() => shown(s) === 'ready 찜 true 알림 true 취소표 false', '첫 값');
  await s.click(s.button('알림 바꾸기'));
  await s.click(s.button('취소표 바꾸기'));
  await s.click(s.button('찜 바꾸기'));
  await s.until(() => shown(s) === 'ready 찜 false 알림 false 취소표 true', '바뀐 값');
  assert.deepEqual([reads(s, '/v1/wishes'), reads(s, '/v1/subscriptions')], [1, 1]);
  await s.click(s.button('회차 바꾸기'));
  await s.until(() => shown(s) === 'ready 찜 false 알림 false 취소표 false', '다른 회차');
  await s.click(s.button('회차 바꾸기'));
  await s.until(() => shown(s) === 'ready 찜 false 알림 false 취소표 true', '돌아온 회차');
  assert.equal(reads(s, '/v1/wishes'), 1, '찜은 공연 단위라 회차를 바꿔도 묻지 않는다');
});

test('FE-T50 웹 ㊴ 회차를 바꾸면 새 답이 오기 전에 앞 회차의 신청 상태를 보이지 않는다', async (t) => {
  const s = await openDetail(t);
  await s.until(() => shown(s).includes('알림 true'), '첫 회차');
  const next = held(ok({ items: [], nextCursor: null }));
  s.server.routes['GET /v1/subscriptions'] = next;
  await s.click(s.button('회차 바꾸기'));
  assert.ok(shown(s).includes('알림 모름'));
  next.release();
  await s.until(() => shown(s).includes('알림 false'), '새 회차');
});

test('FE-T50 웹 ㊵ 다른 탭에서 계정이 바뀌면 앞 사람의 찜과 알림을 모르는 상태로 돌아간다', async (t) => {
  const s = await openDetail(t);
  await s.until(() => shown(s).startsWith('ready'), '앞 사람의 값');
  const wishes = held(ok({ items: [], nextCursor: null }));
  const alerts = held(ok({ items: [], nextCursor: null }));
  Object.assign(s.server.routes, { 'GET /v1/wishes': wishes, 'GET /v1/subscriptions': alerts });
  const otherTab = new BroadcastChannel('peaket.session');
  t.after(() => otherTab.close());
  otherTab.postMessage({ identity: 'member:다른 사람' });
  await s.until(() => reads(s, '/v1/wishes') === 2 && reads(s, '/v1/subscriptions') === 2, '새로 묻기');
  assert.equal(shown(s), 'loading 찜 모름 알림 모름 취소표 false');
  wishes.release();
  alerts.release();
  await s.until(() => shown(s) === 'ready 찜 false 알림 false 취소표 false', '새 사람의 값');
});

test('FE-T50 웹 ㊶ 보내지 못한 오프라인 찜이 있으면 서버 값보다 그 마지막 동작을 따른다(FE-T37)', async (t) => {
  const { queueWish, serializeWishQueue, WISH_QUEUE_KEY } = await import('../../../features/wish-queue/queue.ts');
  const s = await openDetail(t, {}, { [WISH_QUEUE_KEY]: serializeWishQueue(queueWish([], 'p-1', 'DELETE', Date.now())) });
  await s.until(() => shown(s).startsWith('ready 찜 false'), '대기열의 값');
});
