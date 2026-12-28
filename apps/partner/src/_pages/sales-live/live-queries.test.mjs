// 판매 현황의 주기 조회를 실제 화면에서 본다(SCR-026, docs/frontend.md §4.4.3, ADR-0091, ADR-0600). 요청은 서버 대역이 받은 것을 센다.
// 간격의 규칙은 model/live-poll.test.mjs가 순수 함수로 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { button, says } from '../../shared/lib/render.test.auth.mjs';
import { asked, DETAIL, detailOf, LIVE, openEvent, R1 } from '../../shared/lib/render.test.event.mjs';
import { held, ok, status } from '../../shared/lib/render.test.harness.mjs';

const NOW = Date.parse('2026-12-25T02:00:20.000Z');
const MIN = 60_000;
/** 집계는 매분 0초에 나온다. 지금부터 다음 0초까지가 다음 집계다 */
const snapshotNow = (sold) => () => {
  const asOf = Math.floor(Date.now() / MIN) * MIN;
  return ok({ asOf: new Date(asOf).toISOString(), nextUpdateAt: new Date(asOf + MIN).toISOString(), sold, remaining: 1200, projectedSoldOutAt: null, waiting: 0, queueEntries: 0, sections: [], soldPerMinute: [] })();
};

async function openLive(t, answer = snapshotNow(777)) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: NOW });
  const onSale = detailOf();
  const s = await openEvent(t, 'live', { routes: { [DETAIL]: ok({ ...onSale, events: onSale.events.map((e) => ({ ...e, openAt: '2026-12-24T11:00:00.000Z', saleStatus: 'ON_SALE' })) }), [LIVE(R1)]: answer } });
  // 브라우저에서는 문서의 visibilitychange가 창까지 올라간다. 서버 값 캐시는 창에서 듣는다
  document.addEventListener('visibilitychange', (e) => window.fire('visibilitychange', e));
  await s.until(() => asked(s, LIVE(R1)) === 1, '첫 집계');
  await s.settle();
  return {
    s,
    count: () => asked(s, LIVE(R1)),
    pass: async (ms) => {
      t.mock.timers.tick(ms);
      await s.settle();
    },
  };
}

test('FE-T50 파트너 1 SCR-026 ④ 다음 집계 시각 뒤 0~5초 안에 한 번 묻고 새 값을 보이며, 떠나면 멈춘다', async (t) => {
  const { s, count, pass } = await openLive(t);
  await says(s, '777');
  s.server.routes[LIVE(R1)] = snapshotNow(888);
  await pass(39_000);
  assert.equal(count(), 1, '집계가 나오기 전에 물었다');
  await pass(6_100);
  assert.equal(count(), 2);
  await says(s, '888');
  await s.leave();
  await pass(10 * MIN);
  assert.equal(count(), 2, '떠난 뒤에도 물었다');
});

test('FE-T50 파트너 2 SCR-026 ④ 숨긴 탭은 5분마다 묻고, 다시 보이면 바로 한 번 묻는다', async (t) => {
  const { s, count, pass } = await openLive(t);
  await s.show(false);
  await pass(4 * MIN);
  assert.equal(count(), 1, '숨긴 탭이 1분마다 물었다');
  await pass(MIN + 6_000);
  assert.equal(count(), 2, '숨긴 탭이 5분이 지나도 묻지 않았다');
  await s.show(true);
  await s.until(() => count() === 3, '다시 보이면 바로 묻기');
});

test('FE-T50 파트너 3 SCR-026 ③ 조회가 실패해도 마지막 값을 두고, 두 번 잇달아 실패하면 갱신 늦음을 알리며, 다시 되면 거둔다', async (t) => {
  const { s, count, pass } = await openLive(t);
  await says(s, '777');
  s.server.routes[LIVE(R1)] = status(500);
  await pass(46_000);
  assert.ok(s.shownText().includes('777') && !s.shownText().includes('갱신이 늦어'), '한 번 실패로 경고했다');
  await pass(66_000);
  assert.equal(count(), 3);
  await says(s, '갱신이 늦어 마지막 집계를 보여 주고 있습니다');
  assert.ok(s.shownText().includes('777'), '마지막 값을 지웠다');
  s.server.routes[LIVE(R1)] = snapshotNow(999);
  await pass(66_000);
  await says(s, '999');
  assert.ok(!s.shownText().includes('갱신이 늦어'));
});

test('FE-T50 파트너 4 SCR-026 값을 한 번도 받지 못한 채 다시 묻는 동안에도 실패 글이 깜빡이지 않는다', async (t) => {
  const { s, count, pass } = await openLive(t, status(500));
  await says(s, '실시간 집계를 불러오지 못했습니다');
  const slow = held(status(500));
  s.server.routes[LIVE(R1)] = slow;
  await pass(66_000);
  assert.equal(count(), 2);
  assert.ok(s.shownText().includes('실시간 집계를 불러오지 못했습니다'), '다시 묻는 동안 실패 글이 사라졌다');
  slow.release();
});

test('FE-T50 파트너 5 SCR-026 [새로고침]을 잇달아 눌러도 한 번만 보낸다', async (t) => {
  const { s, count } = await openLive(t);
  const slow = held(snapshotNow(778));
  s.server.routes[LIVE(R1)] = slow;
  const again = button(s, '새로고침');
  await Promise.all([s.click(again), s.click(again)]);
  assert.equal(count(), 2);
  slow.release();
  await says(s, '778');
});

test('SCR-026 오픈 전에는 언제 시작하는지 알리고 집계를 묻지 않으며, 열어 둔 채 오픈하면 회차를 다시 읽고 집계를 묻는다', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: NOW });
  const base = detailOf();
  const at = (saleStatus) => ok({ ...base, events: base.events.map((e, i) => ({ ...e, openAt: i === 0 ? new Date(NOW + 2 * MIN).toISOString() : '2027-03-10T11:00:00.000Z', saleStatus: i === 0 ? saleStatus : 'UPCOMING' })) });
  const s = await openEvent(t, 'live', { routes: { [DETAIL]: at('UPCOMING'), [LIVE(R1)]: snapshotNow(0) } });
  await says(s, '아직 판매를 시작하지 않았습니다');
  await says(s, '2026년 12월 25일(금) 11:02에 시작합니다');
  const pass = async (ms) => {
    t.mock.timers.tick(ms);
    await s.settle();
  };
  await pass(MIN);
  assert.equal(asked(s, DETAIL), 1, '오픈 전에 되풀이해 물었다');
  assert.equal(asked(s, LIVE(R1)), 0, '오픈 전에 집계를 물었다');
  s.server.routes[DETAIL] = at('ON_SALE');
  await pass(MIN + 6_000);
  await s.until(() => asked(s, LIVE(R1)) > 0, '오픈 뒤 첫 집계');
  await s.until(() => !/오픈 전입니다|시작하지 않았습니다/.test(s.shownText()), '오픈 전 안내 걷힘');
  assert.equal(asked(s, DETAIL), 2);
});
