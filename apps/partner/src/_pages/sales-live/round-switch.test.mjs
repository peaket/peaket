// 판매 현황에서 회차를 바꿀 때와 그래프·표 보기(SCR-026, d5 §6.9)를 실제 화면에서 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buttons, says } from '../../shared/lib/render.test.auth.mjs';
import { asked, DETAIL, detailOf, EVENTS, LIVE, openEvent, R1, R2 } from '../../shared/lib/render.test.event.mjs';
import { held, nameOf, ok, status } from '../../shared/lib/render.test.harness.mjs';

const snapshot = (over = {}) => ok({
  asOf: new Date().toISOString(), nextUpdateAt: new Date(Date.now() + 60_000).toISOString(), sold: 777, remaining: 1200, projectedSoldOutAt: null, waiting: 0, queueEntries: 0,
  sections: [{ sectionId: '1층', remaining: 1200 }], soldPerMinute: [{ minute: '2026-12-25T02:00:00.000Z', sold: 41 }], ...over,
});
const detail = ok(detailOf({ events: EVENTS.map((e) => ({ ...e, saleStatus: 'ON_SALE' })) }));
const openLive = (t, routes) => openEvent(t, 'live', { search: `?round=${R1}`, routes: { [DETAIL]: detail, [LIVE(R1)]: snapshot(), [LIVE(R2)]: snapshot({ sold: 333 }), ...routes } });
const chosen = (s) => s.shown((n) => n.tag === 'a' && n.closest('nav[aria-label="회차 고르기"]') !== null && n.getAttribute('aria-current') === 'page').map((n) => n.getAttribute('href'));

test('SCR-026 회차 ① 주소의 회차가 바뀌면 그 회차를 묻고, 읽는 동안 앞 회차의 숫자를 보이지 않는다', async (t) => {
  const slow = held(snapshot({ sold: 333 }));
  const s = await openLive(t, { [LIVE(R2)]: slow });
  await says(s, '777');
  await s.go(`?round=${R2}`);
  assert.ok(!s.shownText().includes('777'), '앞 회차의 숫자가 남았다');
  assert.match(chosen(s)[0], new RegExp(`round=${R2}`));
  slow.release();
  await says(s, '333');
  assert.deepEqual([asked(s, LIVE(R1)), asked(s, LIVE(R2)), asked(s, DETAIL)], [1, 1, 1]);
});

test('SCR-026 회차 ② 앞 회차의 늦은 답이 바꾼 회차의 숫자를 덮지 않는다', async (t) => {
  const slow = held(snapshot());
  const s = await openLive(t, { [LIVE(R1)]: slow });
  await s.go(`?round=${R2}`);
  await says(s, '333');
  slow.release();
  await s.settle();
  assert.ok(s.shownText().includes('333') && !s.shownText().includes('777'));
});

test('SCR-026 회차 ③ 앞 회차의 실패를 바꾼 회차의 실패로 세지 않는다', async (t) => {
  const s = await openLive(t, { [LIVE(R1)]: status(500) });
  await says(s, '실시간 집계를 불러오지 못했습니다');
  await s.go(`?round=${R2}`);
  await says(s, '333');
  assert.doesNotMatch(s.shownText(), /불러오지 못했습니다|갱신이 늦어/);
});

test('SCR-026 보기 ① [표로 보기]는 누른 카드만 바꾸고, 기록이 없으면 두 보기 모두 까닭을 적는다', async (t) => {
  const s = await openLive(t, {});
  await says(s, '777');
  const tables = () => s.shown((n) => n.tag === 'table').length;
  assert.equal(tables(), 0);
  const [minutes, sections] = buttons(s, '표로 보기');
  await s.click(minutes);
  assert.equal(tables(), 1);
  await s.click(sections);
  assert.equal(tables(), 2);
  assert.deepEqual(buttons(s, '표로 보기').map((b) => [nameOf(b), b.getAttribute('aria-pressed')]), [['표로 보기', 'true'], ['표로 보기', 'true']]);
  s.server.routes[LIVE(R2)] = snapshot({ sold: 0, sections: [], soldPerMinute: [] });
  await s.go(`?round=${R2}`);
  await says(s, '아직 판매 기록이 없습니다');
  assert.ok(s.shownText().includes('구역별 잔여석 집계가 없습니다'));
  assert.equal(tables(), 0);
});
