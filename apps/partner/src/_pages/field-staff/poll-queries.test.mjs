// 현장 운영의 주기 조회를 실제 화면에서 본다(SCR-037, docs/frontend.md §4.4.6, ADR-0091, ADR-0600). 요청은 서버 대역이 받은 것을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { button, says } from '../../shared/lib/render.test.auth.mjs';
import { asked, DETAIL, detailOf, eventOf, openPage, PRODUCTION, R1, R2 } from '../../shared/lib/render.test.event.mjs';
import { ok, status } from '../../shared/lib/render.test.harness.mjs';

const GATE = `GET /v1/partner/events/${R1}/gate-status`;
const FLAGS = `GET /v1/partner/events/${R1}/flags`;
const gate = (name) => ok({ devices: [{ deviceId: '0190f3a1-7c2e-7a00-8000-0000000d0001', name, ready: true, pendingUploads: 0 }], ticketsByZone: {}, entriesByZone: {}, rejectsByReason: {}, openFlags: 0, boothCount: 0, overrideCount: 0 });
const flag = (n) => ({ flagId: `0190f3a1-7c2e-7a00-8000-0000000f000${n}`, createdAt: '2026-12-25T01:00:00.000Z', seatLabel: `1층 ${n}번`, kind: 'DUPLICATE', status: 'OPEN' });

async function openOps(t, routes = {}, search = '') {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: Date.parse('2026-12-25T02:00:00.000Z') });
  const s = await openPage(t, {
    pathname: `/events/${PRODUCTION}/staff`,
    file: 'events/[id]/staff/page.tsx',
    params: { id: PRODUCTION },
    search,
    routes: { [DETAIL]: ok(detailOf()), [GATE]: gate('동문-01'), [FLAGS]: ok({ items: [], nextCursor: null }), ...routes },
  });
  // 브라우저에서는 문서의 visibilitychange가 창까지 올라간다. 서버 값 캐시는 창에서 듣는다
  document.addEventListener('visibilitychange', (e) => window.fire('visibilitychange', e));
  await says(s, '동문-01');
  return {
    s,
    pass: async (ms) => {
      t.mock.timers.tick(ms);
      await s.settle();
    },
  };
}

test('FE-T50 파트너 6 SCR-037 ③ 현황은 10초마다 묻고, 숨긴 탭은 60초마다, 다시 보이면 바로 묻는다', async (t) => {
  const { s, pass } = await openOps(t);
  s.server.routes[GATE] = gate('서문-02');
  await pass(7_900);
  assert.equal(asked(s, GATE), 1, '주기보다 이르게 물었다');
  await pass(4_200);
  assert.equal(asked(s, GATE), 2);
  await says(s, '서문-02');
  await s.show(false);
  await pass(47_000);
  assert.equal(asked(s, GATE), 2, '숨긴 탭이 10초마다 물었다');
  await pass(25_100);
  assert.equal(asked(s, GATE), 3, '숨긴 탭이 60초가 지나도 묻지 않았다');
  await s.show(true);
  await s.until(() => asked(s, GATE) === 4, '다시 보이면 바로 묻기');
});

test('FE-T50 파트너 7 SCR-037 ③ 조회가 실패해도 마지막 값을 두고 까닭을 알리며, 두 번 잇달아 실패하면 오래된 값이라고 한다', async (t) => {
  const { s, pass } = await openOps(t);
  s.server.routes[GATE] = status(500);
  await pass(12_100);
  await says(s, '지금 값을 읽지 못해 마지막으로 읽은 값을 보여 줍니다');
  assert.ok(s.shownText().includes('동문-01') && !s.shownText().includes('오래된 값'));
  await pass(12_100);
  await says(s, '오래된 값');
  assert.ok(s.shownText().includes('동문-01'), '마지막 값을 지웠다');
});

test('FE-T50 파트너 8 SCR-037 이상 표시를 더 펴면 받은 커서로 잇고, 여러 장을 편 동안에는 저절로 바꾸지 않는다', async (t) => {
  const pages = (req) => (new URLSearchParams(req.query).get('cursor') === null ? ok({ items: [flag(1)], nextCursor: 'c2' })() : ok({ items: [flag(1), flag(2)], nextCursor: null })());
  const { s, pass } = await openOps(t, { [FLAGS]: pages });
  await says(s, '1층 1번');
  await pass(12_100);
  assert.equal(asked(s, FLAGS), 2, '첫 장은 10초마다 새로 읽는다');
  await s.click(button(s, '이상 표시 더 보기'));
  await says(s, '1층 2번');
  assert.equal(s.shownText().split('1층 1번').length - 1 > 0, true);
  const before = asked(s, FLAGS);
  await pass(90_000);
  assert.equal(asked(s, FLAGS), before, '펴 놓은 목록을 저절로 바꿨다');
});

test('SCR-037 이상 표시를 여러 장 편 동안에는 10초마다 갱신한다고 적지 않는다', async (t) => {
  const pages = (req) => (new URLSearchParams(req.query).get('cursor') === null ? ok({ items: [flag(1)], nextCursor: 'c2' })() : ok({ items: [flag(2)], nextCursor: null })());
  const { s } = await openOps(t, { [FLAGS]: pages });
  await says(s, '10초마다 갱신 · 마지막');
  await s.click(button(s, '이상 표시 더 보기'));
  await says(s, '1층 2번');
  assert.ok(!s.shownText().includes('10초마다 갱신 · 마지막'), s.shownText());
  await says(s, '자동 갱신 멈춤');
});

test('SCR-037 주소의 회차가 이 공연에 없어도, 처음 고른 회차를 보는 동안 다른 회차로 넘어가지 않는다', async (t) => {
  const now = Date.parse('2026-12-25T02:00:00.000Z');
  const at = (ms) => new Date(now + ms).toISOString();
  const MIN = 60_000;
  const events = [eventOf(R1, at(60 * MIN), { entryOpensAt: at(-60 * MIN) }), eventOf(R2, at(120 * MIN), { entryOpensAt: at(MIN) })];
  const second = `GET /v1/partner/events/${R2}/gate-status`;
  const { s, pass } = await openOps(t, { [DETAIL]: ok(detailOf({ events })), [second]: gate('남문-09'), [`GET /v1/partner/events/${R2}/flags`]: ok({ items: [], nextCursor: null }) }, '?round=0190f3a1-7c2e-7a00-8000-00000000e0ff');
  await pass(95_000);
  assert.equal(asked(s, second), 0, '보던 회차가 저절로 바뀌었다');
  assert.ok(s.shownText().includes('동문-01'));
});
