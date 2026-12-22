// 판매 현황의 '읽지 못함'과 '아직 없음'(SCR-026, d5 §6.9, ADR-0520 결정 1). 계획 FEAT-partner-event-truth-2026-12-23 ET-12.
// 답은 ops-svc get-partner-live-snapshot.ts의 것이다: 실시간 표를 읽지 못하면 503 dependency-unavailable, 소속을 확인하지 못하면 503 authz-unavailable,
// 판매 승인 전이라 집계할 것이 아직 없는 회차는 404 not-found, 오픈 전의 승인된 회차는 200에 0이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, status } from '../../shared/lib/render.test.harness.mjs';
import { alertsShown, buttons, contractOf, says } from '../../shared/lib/render.test.auth.mjs';
import { asked, DETAIL, detailOf, draftOf, EVENTS, LIVE, NOT_FOUND, openEvent, R1, TITLE, waitAlert } from '../../shared/lib/render.test.event.mjs';

const NONE_YET = '아직 판매 기록이 없습니다';
const FAILED = /불러오지 못했습니다|확인하지 못했습니다|읽지 못했습니다/;
const snapshot = (over = {}) => ({ asOf: new Date().toISOString(), nextUpdateAt: new Date(Date.now() + 60_000).toISOString(), sold: 0, remaining: 1200, projectedSoldOutAt: null, waiting: 0, queueEntries: 0, sections: [], soldPerMinute: [], ...over });
const openLive = async (t, answer, detail = detailOf()) => {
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
  test(`ET-12 ${n} 오픈 전이라도 ${what}이면 알리고 다시 확인할 수 있다. 판매 기록이 없다고 하지 않는다`, async (t) => {
    const s = await openLive(t, answer);
    await waitAlert(s, FAILED, '집계 실패');
    assert.ok(!s.shownText().includes(NONE_YET));
    assert.match(s.shownText(), /오픈 전/);
    const before = asked(s, LIVE(R1));
    s.server.routes[LIVE(R1)] = ok(snapshot());
    await s.click(buttons(s, /다시/)[0]);
    await s.until(() => alertsShown(s) === '', '회복');
    assert.equal(asked(s, LIVE(R1)), before + 1);
    assert.equal(asked(s, DETAIL), 1, '공연까지 다시 읽었다');
    assert.ok(s.shownText().includes(NONE_YET));
  });
}

test('ET-12 ④ 오픈 전 회차가 0으로 답하면 실패가 아니라 아직 판매 기록이 없는 것이다', async (t) => {
  const s = await openLive(t, ok(snapshot()));
  await says(s, NONE_YET);
  assert.equal(alertsShown(s), '');
  assert.doesNotMatch(s.shownText(), FAILED);
});

for (const [n, what, detail] of [
  ['⑤', '승인받은 적 없는 공연', draftOf()],
  ['⑥', '승인 뒤 더해 아직 승인 전인 회차', detailOf({ saleReview: 'SUBMITTED', hasPendingRevision: true, events: [{ ...EVENTS[0], pending: true, saleStatus: null }, EVENTS[1]] })],
]) {
  test(`ET-12 ${n} 판매 승인 전이라 집계가 아직 없는 것(404, ${what})은 실패로 보이지 않는다`, async (t) => {
    const s = await openLive(t, NOT_FOUND, detail);
    await s.settle();
    assert.equal(alertsShown(s), '');
    assert.doesNotMatch(s.shownText(), /실시간 집계를 불러오지 못했습니다|공연을 찾을 수 없습니다|찾을 수 없습니다/);
  });
}
