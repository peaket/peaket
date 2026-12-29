// 소비자 웹의 머리는 하나이고 예매 정보는 그 아래 예매 줄에 둔다(CMP-065, SCR-009~012, ADR-0635, docs/design/d5-screen-blueprint.md §3.1).
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, open } from '../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};

const BOOKING = { title: '시험 공연', subtitle: '1/1(금) 18:00 · 시험 공연장', closeHref: '/events/e-1' };
const HOLD = { text: '6:59', ariaLabel: '홀드 남은 시간 6분 59초' };

/** 셸 하나를 그린다. gone은 셸이 옮겨 달라고 한 곳, left는 구매 세션을 끝낸 횟수다 */
async function shell(t, booking) {
  const log = { gone: [], left: 0 };
  const s = await open(t, {
    pathname: '/booking/e-1/seats',
    server: fanServer({}),
    screen: async () => {
      const { WebShell } = await import('@peaket/ds/WebShell');
      const onClose = async () => {
        log.left += 1;
        log.gone.push('정리');
      };
      return createElement(WebShell, {
        user: { name: '지민' },
        ...(booking ? { booking: { ...BOOKING, onClose, ...booking } } : {}),
        onNavigate: (href) => log.gone.push(href),
        children: createElement('main', { id: 'main' }, '본문'),
      });
    },
  });
  const links = (name) => s.all((n) => n.tag === 'a' && (n.getAttribute('aria-label') === name || n.children.join('') === name));
  return { s, log, link: (name) => links(name)[0], regions: () => s.all((n) => n.getAttribute?.('aria-label') === '예매 정보') };
}
const isAsking = (s) => /예매를 그만하고 나갈까요/.test(s.text());

test('CMP-065 예매 중에도 홈과 같은 머리를 그리고, 공연 정보와 남은 시간은 그 아래 예매 줄에 한 번만 둔다', async (t) => {
  const home = await shell(t, null);
  const seats = await shell(t, { hold: HOLD, backHref: '/booking/e-1/seats' });
  const headers = ({ s }) => s.all((n) => n.tag === 'header').map((n) => n.getAttribute('class') ?? n.className);
  assert.ok(headers(home).length > 0);
  assert.deepEqual(headers(seats), headers(home));
  assert.equal(home.regions().length, 0);
  assert.equal(seats.regions().length, 1);
  for (const word of ['시험 공연', '1/1(금) 18:00 · 시험 공연장', '6:59']) assert.equal(seats.s.text().split(word).length - 1, word === '시험 공연' ? 2 : 1, word);
  assert.ok(seats.link('이전 단계로 가기'));
  assert.ok(seats.link('공연'), '주 메뉴가 있다');
});

test('CMP-065 예매 흐름에는 바닥글을 두지 않는다', async (t) => {
  assert.equal((await shell(t, null)).s.all((n) => n.tag === 'footer').length > 0, true);
  assert.equal((await shell(t, {})).s.all((n) => n.tag === 'footer').length, 0);
});

test('SCR-010 좌석을 잡은 채 머리의 메뉴를 누르면 먼저 묻고, 계속 예매하기를 고르면 남는다', async (t) => {
  const { s, log, link } = await shell(t, { confirmLeave: true, hold: HOLD });
  await s.click(link('공연'));
  await s.until(() => isAsking(s), '나갈지 묻는다');
  assert.deepEqual(log.gone, []);
  await s.click(s.button('계속 예매하기'));
  assert.equal(isAsking(s), false);
  assert.deepEqual(log, { gone: [], left: 0 });
});

test('SCR-010·SCR-011 나가기를 고르면 구매 세션을 한 번 끝낸 뒤 누른 곳으로 옮긴다', async (t) => {
  const { s, log, link } = await shell(t, { confirmLeave: true, hold: HOLD });
  await s.click(link('PEAKET 홈'));
  await s.until(() => isAsking(s), '나갈지 묻는다');
  await s.click(s.button('나가기'));
  await s.until(() => log.gone.length === 2, '옮긴다');
  assert.deepEqual(log, { gone: ['정리', '/'], left: 1 });
});

test('SCR-010 새 탭으로 여는 누름은 이 화면을 떠나지 않으므로 묻지 않는다', async (t) => {
  const { s, link } = await shell(t, { confirmLeave: true, hold: HOLD });
  await s.click(link('공연'), { ctrlKey: true });
  assert.equal(isAsking(s), false);
});

test('SCR-009·SCR-010 잡은 좌석이 없으면 묻지 않는다', async (t) => {
  const { s, link } = await shell(t, { confirmLeave: false });
  await s.click(link('공연'));
  assert.equal(isAsking(s), false);
});
