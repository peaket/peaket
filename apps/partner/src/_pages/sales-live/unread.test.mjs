// 판매 현황의 '읽지 못함'과 '아직 없음'(SCR-026, d5 §6.9, ADR-0520 결정 1). 계획 FEAT-partner-event-truth-2026-12-23 ET-12.
// 답은 ops-svc get-partner-live-snapshot.ts의 것이다: 실시간 표를 읽지 못하면 503 dependency-unavailable, 소속을 확인하지 못하면 503 authz-unavailable,
// 판매 승인 전이라 집계할 것이 아직 없는 회차는 404 not-found다. 판매를 시작하지 않은 회차는 화면이 묻지 않는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, status } from '../../shared/lib/render.test.harness.mjs';
import { alertsShown, buttons, contractOf, says } from '../../shared/lib/render.test.auth.mjs';
import { asked, DETAIL, detailOf, draftOf, EVENTS, LIVE, NOT_FOUND, openEvent, R1, TITLE, waitAlert } from '../../shared/lib/render.test.event.mjs';

const NONE_YET = '아직 판매 기록이 없습니다';
const FAILED = /불러오지 못했습니다|확인하지 못했습니다|읽지 못했습니다/;
const snapshot = (over = {}) => ({ asOf: new Date().toISOString(), nextUpdateAt: new Date(Date.now() + 60_000).toISOString(), sold: 0, remaining: 1200, projectedSoldOutAt: null, waiting: 0, queueEntries: 0, sections: [], soldPerMinute: [], ...over });
/** 판매 중인 회차 */
const onSale = (over = {}) => detailOf({ events: EVENTS.map((e) => ({ ...e, openAt: '2026-12-01T11:00:00.000Z', saleStatus: 'ON_SALE', ...over })) });
const openLive = async (t, answer, detail = onSale()) => {
  const s = await openEvent(t, 'live', { routes: { [DETAIL]: ok(detail), [LIVE(R1)]: answer } });
  await says(s, TITLE);
  await s.until(() => asked(s, LIVE(R1)) > 0, '집계 읽기');
  await s.settle();
  return s;
};

test('ET 준비 ⑧ 대역의 LiveSnapshot이 계약과 같다', async () => {
  (await contractOf('LiveSnapshot')).parse(snapshot());
});

for (const [n, what, answer] of [
  ['①', '실시간 표를 읽지 못함(503)', status(503, 'dependency-unavailable', { 'retry-after': '60' })],
  ['②', '소속을 확인하지 못함(503)', status(503, 'authz-unavailable')],
  ['③', '서버 오류(500)', status(500)],
]) {
  test(`ET-12 ${n} 판매 중에 ${what}이면 알리고 다시 확인할 수 있다. 판매 기록이 없다고 하지 않는다`, async (t) => {
    const s = await openLive(t, answer);
    await waitAlert(s, FAILED, '집계 실패');
    assert.ok(!s.shownText().includes(NONE_YET));
    assert.doesNotMatch(s.shownText(), /오픈 전|시작하지 않았습니다/);
    const before = asked(s, LIVE(R1));
    s.server.routes[LIVE(R1)] = ok(snapshot());
    await s.click(buttons(s, /다시/)[0]);
    await s.until(() => alertsShown(s) === '', '회복');
    assert.equal(asked(s, LIVE(R1)), before + 1);
    assert.equal(asked(s, DETAIL), 1, '공연까지 다시 읽었다');
    assert.ok(s.shownText().includes(NONE_YET));
  });
}

test('ET-12 ④ 갓 오픈한 회차가 0으로 답하면 실패가 아니라 아직 판매 기록이 없는 것이다', async (t) => {
  const s = await openLive(t, ok(snapshot()));
  await says(s, NONE_YET);
  assert.equal(alertsShown(s), '');
  assert.doesNotMatch(s.shownText(), FAILED);
});

test('ET-12 ④-1 이미 팔렸는데 분당 기록만 아직 없으면 판매가 없다고 하지 않는다', async (t) => {
  const s = await openLive(t, ok(snapshot({ sold: 6, remaining: 58 })));
  await says(s, '아직 보일 분당 판매가 없습니다');
  assert.ok(!s.shownText().includes(NONE_YET));
  assert.doesNotMatch(s.shownText(), /최근 5분 판매가 없습니다/);
});

for (const [n, what, detail, title, when] of [
  ['⑤', '승인받은 적 없는 공연', draftOf(), '판매 승인 전입니다', '승인되면 2027년 1월 10일(일) 20:00에 판매를 시작합니다.'],
  ['⑥', '승인 뒤 더해 아직 승인 전인 회차', detailOf({ saleReview: 'SUBMITTED', hasPendingRevision: true, events: [{ ...EVENTS[0], pending: true, saleStatus: null }, EVENTS[1]] }), '판매 승인 전입니다', '승인되면 2027년 1월 10일(일) 20:00에 판매를 시작합니다.'],
  ['⑦', '승인된 오픈 전 회차', detailOf(), '아직 판매를 시작하지 않았습니다', '2027년 1월 10일(일) 20:00에 시작합니다.'],
]) {
  test(`ET-12 ${n} 판매를 시작하지 않은 회차(${what})는 집계를 묻지 않고 언제부터 볼 수 있는지 알린다`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-25T02:00:00.000Z') });
    const s = await openEvent(t, 'live', { routes: { [DETAIL]: ok(detail), [LIVE(R1)]: NOT_FOUND } });
    await says(s, title);
    await s.settle();
    assert.ok(s.shownText().includes(when));
    assert.equal(asked(s, LIVE(R1)), 0, '실패할 집계를 물었다');
    assert.equal(alertsShown(s), '');
    assert.doesNotMatch(s.shownText(), FAILED);
  });
}
