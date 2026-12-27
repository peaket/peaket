// 회차 취소의 다시 읽기와 회차를 빠르게 바꿀 때(SCR-044, d5 §6.12, ADR-0520 결정 1). 계획 FEAT-partner-event-truth-2026-12-23 ET-18.
// 콘솔의 /events/[id]/cancellation을 실제로 연다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, held, ok, status } from '../../../shared/lib/render.test.harness.mjs';
import { alertsShown, bodyOf, button, buttons, contractOf, dialog, everSaid, fieldName, press, says } from '../../../shared/lib/render.test.auth.mjs';
import { asked, CANCELLATION, DETAIL, detailOf, EVENTS, eventOf, NOT_FOUND, NOT_REQUESTED, openEvent, R1, R2, R3, select, TITLE } from '../../../shared/lib/render.test.event.mjs';

const NONE = '이 회차에는 아직 요청이 없습니다';
const FAILED = /요청 상태를 (불러오|읽)지 못했습니다/;
const events = [...EVENTS, eventOf(R3, '2027-02-08T08:00:00.000Z')];
const rejected = (eventId, rejectionReason) => ({
  requestId: '0190f3a1-7c2e-7a00-8000-00000000c001', eventId, kind: 'CANCEL', status: 'REJECTED', requestedAt: '2026-12-20T01:00:00.000Z', reason: '출연진 부상', evidenceRef: null, faultOpinion: null, newStartsAt: null,
  judgementDueAt: null, fault: null, judgementSummary: null, rejectionReason, refundProgress: null, pausedBy: null, postponement: null, compensation: null,
});
const FIRST = '첫 회차의 반려 사유';
const THIRD = '셋째 회차의 반려 사유';
const openCancellation = (t, routes = {}) => openEvent(t, 'cancellation', { search: `?round=${R1}`, routes: { [DETAIL]: ok(detailOf({ events })), [CANCELLATION(R1)]: ok(rejected(R1, FIRST)), [CANCELLATION(R2)]: NOT_REQUESTED, [CANCELLATION(R3)]: ok(rejected(R3, THIRD)), ...routes } });
const round = (s) => select(s, /^회차/);
const go = (s, id) => s.change(round(s), id);

test('ET-18 ① 첫 읽기가 실패하면 다시 읽을 수 있다. 문서를 새로 열지 않는다', async (t) => {
  (await contractOf('PartnerEventCancellationStatus')).parse(rejected(R1, FIRST));
  const s = await openCancellation(t, { [DETAIL]: status(500) });
  await s.until(() => alertsShown(s) !== '', '실패');
  s.server.routes[DETAIL] = ok(detailOf({ events }));
  const followed = await s.click(buttons(s, /다시/).find((b) => b.tag === 'button'));
  assert.equal(followed, null);
  await says(s, FIRST);
  assert.equal(round(s).value, R1);
  assert.match(s.shownText(), new RegExp(TITLE));
  assert.deepEqual([asked(s, DETAIL), s.moves], [2, []]);
  assert.doesNotMatch(alertsShown(s), /못했습니다/);
});

for (const [n, what, late] of [
  ['②', '있는 요청', ok(rejected(R2, '늦게 온 둘째 회차의 사유'))],
  ['③', '요청 없음(404)', NOT_REQUESTED],
  ['④', '실패(500)', status(500)],
]) {
  test(`ET-18 ${n} 회차를 빠르게 바꾸면, 앞 회차의 늦은 답(${what})이 마지막에 고른 회차의 상태를 덮지 않는다`, async (t) => {
    const slow = held(late);
    const s = await openCancellation(t, { [CANCELLATION(R2)]: slow });
    await says(s, FIRST);
    await go(s, R2);
    await go(s, R3);
    await says(s, THIRD);
    slow.release();
    await s.settle();
    assert.equal(round(s).value, R3);
    assert.ok(s.shownText().includes(THIRD), s.shownText());
    assert.ok(!s.shownText().includes('늦게 온'));
    assert.ok(!s.shownText().includes(NONE));
    assert.doesNotMatch(s.shownText(), FAILED);
  });
}

test('ET-18 ⑤ 새로 고른 회차를 읽는 동안 앞 회차의 상태를 그 회차의 것처럼 보이지 않는다', async (t) => {
  const slow = held(ok(rejected(R3, THIRD)));
  const s = await openCancellation(t, { [CANCELLATION(R3)]: slow });
  await says(s, FIRST);
  await go(s, R3);
  assert.ok(!s.shownText().includes(FIRST), '셋째 회차를 골랐는데 첫 회차의 상태가 보인다');
  assert.ok(!s.shownText().includes(NONE), '읽는 중인데 요청이 없다고 했다');
  slow.release();
  await says(s, THIRD);
});

test('ET-18 ⑥ 상태를 읽지 못하면 요청이 없다고 하지 않고 다시 읽기를 준다. 공연은 다시 읽지 않고 적던 사유도 그대로다', async (t) => {
  const s = await openCancellation(t, { [CANCELLATION(R1)]: status(500) });
  await says(s, FAILED);
  assert.equal(everSaid(s, NONE), false);
  const [reason] = s.shown((n) => n.tag === 'textarea');
  await s.change(reason, '적던 사유');
  s.server.routes[CANCELLATION(R1)] = ok(rejected(R1, FIRST));
  await s.click(buttons(s, /다시/)[0]);
  await says(s, FIRST);
  assert.deepEqual([asked(s, DETAIL), asked(s, CANCELLATION(R1))], [1, 2]);
  assert.doesNotMatch(s.shownText(), FAILED);
  assert.equal(s.shown((n) => n.tag === 'textarea')[0].value, '적던 사유');
});

test('ET-18 ⑦ 요청이 없는 회차(404)는 실패가 아니다', async (t) => {
  const s = await openCancellation(t);
  await go(s, R2);
  await says(s, NONE);
  assert.doesNotMatch(s.shownText(), FAILED);
  assert.equal(alertsShown(s), '');
});

test('ET-18 ⑦ 회차 자체가 없으면(404 not-found) 요청이 없다고 하지 않고 실패로 알린다(ADR-0617)', async (t) => {
  const s = await openCancellation(t, { [CANCELLATION(R2)]: NOT_FOUND });
  await go(s, R2);
  await s.until(() => FAILED.test(s.shownText()), '실패 안내');
  assert.ok(!s.shownText().includes(NONE), s.shownText());
});

test('ET-18 ⑧ 요청을 보내면 그 회차의 상태를 다시 읽어 보인다. 공연은 다시 읽지 않는다', async (t) => {
  const send = `POST /v1/partner/events/${R2}/cancellation`;
  const requested = { ...rejected(R2, null), status: 'REQUESTED' };
  const s = await openCancellation(t, { [send]: done(202, { requestId: requested.requestId, eventId: R2, kind: 'CANCEL', status: 'REQUESTED' }) });
  await go(s, R2);
  await says(s, NONE);
  await s.check(s.shown((n) => n.tag === 'input' && n.getAttribute('type') === 'radio' && fieldName(s, n) === '취소')[0]);
  await s.change(s.shown((n) => n.tag === 'textarea')[0], '출연진 부상');
  await s.click(button(s, '요청 보내기'));
  s.server.routes[CANCELLATION(R2)] = ok(requested);
  await press(s, '취소 요청 보내기', dialog(s));
  await says(s, '판정 대기');
  assert.deepEqual(await bodyOf(s.server.calls.find((c) => c.method === 'POST'), 'CreatePartnerEventCancellationBody'), { kind: 'CANCEL', reason: '출연진 부상' });
  assert.deepEqual([asked(s, send), asked(s, CANCELLATION(R2)), asked(s, DETAIL)], [1, 2, 1]);
});
