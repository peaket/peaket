// 알림함과 머리의 배지·팝오버가 같은 알림을 나눠 쓰는지 본다(FE-T50 웹 ㉑~㉖, SCR-072, N-T34, docs/frontend.md §3.1.1, ADR-0600).
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, held, ok, open, status } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};

const LIST = '/v1/notifications';
const COUNT = '/v1/notification-unread-count';
const note = (n, over = {}) => ({ notificationId: `n-${n}`, category: 'BOOKING', title: `알림 제목 ${n}`, body: '본문', url: '/my/orders', createdAt: '2026-12-01T00:00:00Z', readAt: null, ...over });
const isUnreadOnly = ({ query }) => new URLSearchParams(query).get('unreadOnly') === 'true';
const NOTES = [note(1), note(2), note(3, { readAt: '2026-12-01T01:00:00Z' })];
const list = (call) => ok({ items: isUnreadOnly(call) ? NOTES.filter((n) => !n.readAt) : NOTES, nextCursor: null, unreadCount: 2 })();
const ROUTES = { [`GET ${LIST}`]: list, [`GET ${COUNT}`]: ok({ count: 2 }) };

const openInbox = (t, routes = {}) =>
  open(t, {
    pathname: '/my/notifications',
    server: fanServer({ ...ROUTES, ...routes }),
    screen: async () => {
      const { NotificationsLive } = await import('./NotificationsLive.tsx');
      const { useHeaderNotifications } = await import('../../../widgets/app-shell/header-notifications.tsx');
      /** 셸의 머리. 넘겨받은 값을 그대로 보인다 */
      function Header() {
        const { unreadCount, items, error, onOpen, onOpenItem } = useHeaderNotifications(true);
        return createElement(
          'header',
          null,
          createElement('output', null, `배지 ${unreadCount}`),
          createElement('button', { type: 'button', onClick: onOpen }, '종'),
          error ? createElement('p', { role: 'alert' }, error) : null,
          (items ?? []).map((item) => createElement('button', { key: item.id, type: 'button', onClick: () => onOpenItem(item) }, `팝오버 ${item.title} ${item.unread ? '안 읽음' : '읽음'}`)),
        );
      }
      return createElement('div', null, createElement(Header), createElement(NotificationsLive));
    },
  });
const badge = (s) => s.all((n) => n.tag === 'output')[0].children.join('');
const rows = (s) => s.all((n) => n.tag === 'a' && /알림 제목/.test(n.getAttribute('aria-label') ?? '')).length;
const reads = (s, path) => s.server.count('GET', path);

test('FE-T50 웹 ㉑ 알림함에서 하나를 읽으면 답을 기다리지 않고 목록에서 빠지고 머리 배지도 줄며, 다시 묻지 않는다', async (t) => {
  const saved = held(status(204));
  const s = await openInbox(t, { [`POST ${LIST}/n-1/read`]: saved });
  await s.until(() => rows(s) === 2 && badge(s) === '배지 2', '안 읽은 알림 둘');
  const before = reads(s, LIST) + reads(s, COUNT);
  await s.click(s.all((n) => n.tag === 'a' && /알림 제목 1/.test(n.getAttribute('aria-label') ?? ''))[0]);
  assert.equal(rows(s), 1);
  assert.equal(badge(s), '배지 1');
  assert.deepEqual(s.moves, [], '저장되기 전에는 옮기지 않는다');
  saved.release();
  await s.until(() => s.moves.length === 1, '알림의 화면으로');
  assert.equal(reads(s, LIST) + reads(s, COUNT), before);
});

test('FE-T50 웹 ㉒ 읽음을 서버가 거절하면 목록과 배지가 되돌아오고 옮기지 않는다', async (t) => {
  const s = await openInbox(t, { [`POST ${LIST}/n-1/read`]: status(400, 'invalid') });
  await s.until(() => rows(s) === 2 && badge(s) === '배지 2', '안 읽은 알림 둘');
  await s.click(s.all((n) => n.tag === 'a' && /알림 제목 1/.test(n.getAttribute('aria-label') ?? ''))[0]);
  await s.settle();
  assert.equal(rows(s), 2);
  assert.equal(badge(s), '배지 2');
  assert.deepEqual(s.moves, []);
});

test('FE-T50 웹 ㉓ [모두 읽음]은 안 읽음 목록을 비우고 배지를 0으로, 팝오버의 항목을 읽음으로 바꾼다', async (t) => {
  const s = await openInbox(t, { 'POST /v1/notification-read-all': status(204) });
  await s.click(s.button('종'));
  await s.until(() => s.text().includes('팝오버 알림 제목 1 안 읽음'), '팝오버');
  await s.click(s.button(/모두 읽음/.exec(s.text())[0]));
  await s.until(() => badge(s) === '배지 0', '배지 0');
  assert.ok(s.text().includes('새로운 알림이 없습니다'));
  assert.ok(s.text().includes('팝오버 알림 제목 1 읽음') && s.text().includes('팝오버 알림 제목 2 읽음'));
});

test('FE-T50 웹 ㉔ 팝오버에서 읽으면 열어 둔 알림함에서도 빠진다', async (t) => {
  const s = await openInbox(t, { [`POST ${LIST}/n-2/read`]: status(204) });
  await s.click(s.button('종'));
  await s.until(() => s.text().includes('팝오버 알림 제목 2 안 읽음') && rows(s) === 2, '팝오버와 알림함');
  await s.click(s.button('팝오버 알림 제목 2 안 읽음'));
  assert.equal(rows(s), 1);
  assert.equal(badge(s), '배지 1');
});

test('FE-T50 웹 ㉕ 창을 다시 보면 30초가 지난 값만 다시 묻고, 팝오버를 30초 안에 다시 열면 묻지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-25T00:00:00Z') });
  const s = await openInbox(t);
  await s.click(s.button('종'));
  await s.until(() => s.text().includes('팝오버 알림 제목 1'), '팝오버');
  await s.click(s.button('종'));
  await s.show(false);
  await s.show(true);
  assert.equal(reads(s, COUNT), 1);
  assert.equal(reads(s, LIST), 2, '팝오버 5건과 알림함 20건');
  t.mock.timers.setTime(Date.parse('2026-12-25T00:00:31Z'));
  await s.show(false);
  await s.show(true);
  assert.equal(reads(s, COUNT), 2);
});

test('FE-T50 웹 ㉖ 서버가 같은 커서를 되풀이하면 [더 보기]를 거둔다', async (t) => {
  const s = await openInbox(t, { [`GET ${LIST}`]: ok({ items: [note(1)], nextCursor: 'c1', unreadCount: 1 }) });
  await s.until(() => rows(s) === 1, '첫 쪽');
  await s.click(s.button('더 보기'));
  await s.until(() => s.buttons('더 보기').length === 0, '끝난 목록');
  assert.equal(rows(s), 1, '겹친 알림은 한 번만 보인다');
});

test('FE-T50 웹 ㊷ 머리 알림의 값을 셸에 올려도, 답을 기다리는 동안과 받은 뒤에 셸을 끝없이 다시 그리지 않는다', async (t) => {
  const answer = held(ok({ count: 2 }));
  const LIMIT = 20;
  let draws = 0;
  const s = await open(t, {
    pathname: '/my/tickets',
    server: fanServer({ [`GET ${COUNT}`]: answer }),
    screen: async () => {
      const { HeaderNotificationsSource } = await import('../../../widgets/app-shell/header-notifications.tsx');
      const { useState } = await import('react');
      /** AppShell처럼 올라온 값을 상태로 든다. 고장 나면 시험이 멈추지 않게 그리기를 끊는다 */
      function Shell() {
        const [value, setValue] = useState(null);
        draws += 1;
        return createElement('div', null, createElement('output', null, `배지 ${value?.unreadCount ?? '없음'}`), draws < LIMIT ? createElement(HeaderNotificationsSource, { onChange: setValue }) : null);
      }
      return createElement(Shell);
    },
  });
  await s.settle();
  const waiting = draws;
  await s.settle();
  assert.ok(waiting < LIMIT, '답을 기다리는 동안 끝없이 다시 그린다');
  assert.equal(draws, waiting);
  answer.release();
  await s.until(() => badge(s) === '배지 2', '안 읽은 수');
  assert.ok(draws < LIMIT);
});
