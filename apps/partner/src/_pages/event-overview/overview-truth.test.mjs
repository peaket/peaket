// 공연 개요의 다시 읽기·사유·회차 바로가기(SCR-063, d5 §6.3, ADR-0520 결정 1). 계획 FEAT-partner-event-truth-2026-12-23 ET-17.
// 콘솔의 /events/[id]를 실제로 연다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flat, held, ok, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { SELLER, sellerOf } from '../../shared/lib/render.test.console.mjs';
import { alertsShown, buttons, says } from '../../shared/lib/render.test.auth.mjs';
import { asked, DETAIL, detailOf, draftOf, EVENTS, eventOf, inMain, openEvent, PRODUCTION, R1, R2, R3, TITLE } from '../../shared/lib/render.test.event.mjs';

const CHANGES = /가격·회차·좌석 등급·좌석맵·판매 정책을 바꾸면 다시 판매 승인을 받/;
const NOTICE = '판매자 고지 미리보기';
const openOverview = (t, detail, routes = {}) => openEvent(t, 'overview', { routes: { [DETAIL]: detail, ...routes } });
const ready = (s) => says(s, /진행 단계/);
/** 그 회차의 줄들. 표와 카드를 함께 그리면 둘 다다 */
const rowsOf = (s, startsAt) => {
  const rows = inMain(s, (n) => ['tr', 'li'].includes(n.tag) && textOf(n).includes(startsAt));
  assert.ok(rows.length > 0, `${startsAt} 회차의 줄이 없다: ${s.shownText()}`);
  return rows;
};

test('ET-17 ① 읽지 못하면 [ 다시 시도 ]가 목록으로 가지 않고 그 공연을 다시 읽는다', async (t) => {
  const s = await openOverview(t, status(500));
  await s.until(() => alertsShown(s) !== '', '실패');
  s.server.routes[DETAIL] = ok(detailOf());
  const followed = await s.click(buttons(s, /다시/)[0]);
  assert.equal(followed, null, '다른 주소로 간다');
  await says(s, TITLE);
  await ready(s);
  assert.deepEqual([asked(s, DETAIL), s.moves, alertsShown(s)], [2, [], '']);
});

test('ET-17 ② 판매자 정보만 실패하면 개요는 그대로 보이고 그 칸만 다시 읽는다', async (t) => {
  const s = await openOverview(t, ok(detailOf()), { [SELLER]: status(500) });
  await ready(s);
  await says(s, /판매자 정보를 (불러오|읽)지 못했습니다/);
  const before = asked(s, SELLER);
  const answer = held(ok(sellerOf()));
  s.server.routes[SELLER] = answer;
  await s.click(buttons(s, /다시/)[0]);
  assert.match(s.shownText(), /진행 단계/, '판매자 정보를 다시 읽는 동안 개요가 사라졌다');
  answer.release();
  await says(s, NOTICE);
  assert.match(s.shownText(), /해오름컴퍼니/);
  assert.deepEqual([asked(s, DETAIL), asked(s, SELLER)], [1, before + 1]);
  assert.doesNotMatch(s.shownText(), /판매자 정보를 (불러오|읽)지 못했습니다/);
});

test('ET-17 ③ 판매자 정보를 읽는 동안 실패했다고 하지 않고, 개요를 붙잡아 두지 않는다', async (t) => {
  const s = await openOverview(t, ok(detailOf()), { [SELLER]: held(ok(sellerOf())) });
  await ready(s);
  assert.doesNotMatch(s.shownText(), /판매자 정보를 (불러오|읽)지 못했습니다/);
});

for (const [n, what, over, words] of [
  ['④', '반려', { saleReview: 'REJECTED', hasApprovalHistory: false, saleApprovedAt: null, rejectionReason: '통신판매업 신고번호 누락' }, '통신판매업 신고번호 누락'],
  ['⑤', '변경 반려', { saleReview: 'REJECTED', rejectionReason: '가격을 올린 근거가 없습니다' }, '가격을 올린 근거가 없습니다'],
  ['⑥', '판매 중지', { saleReview: 'SUSPENDED', suspensionReasonCode: 'SELLER_IDENTITY' }, '판매자 신원 확인 필요'],
]) {
  test(`ET-17 ${n} ${what}의 사유가 보인다`, async (t) => {
    const s = await openOverview(t, ok(detailOf(over)));
    await ready(s);
    assert.ok(s.shownText().includes(words), s.shownText());
    assert.doesNotMatch(s.shownText(), /SELLER_IDENTITY|undefined|null/);
  });
}

test('ET-17 ⑦ 승인된 공연에는 반려나 중지의 사유를 보이지 않는다', async (t) => {
  // 서버는 다시 승인된 뒤에도 지난 반려 사유를 줄 수 있다
  const s = await openOverview(t, ok(detailOf({ rejectionReason: '지난번 사유' })));
  await ready(s);
  assert.doesNotMatch(s.shownText(), /지난번 사유|판매가 멈췄습니다/);
});

test('ET-17 ⑧ 회차 줄마다 그 회차의 현장과 회차 취소로 가는 링크가 있다', async (t) => {
  const s = await openOverview(t, ok(detailOf()));
  await ready(s);
  for (const [startsAt, id] of [['2/6(토) 18:00', R1], ['2/7(일) 17:00', R2]]) {
    const hrefs = rowsOf(s, startsAt).flatMap((r) => flat(r).filter((n) => n.tag === 'a').map((n) => n.getAttribute('href')));
    for (const tab of ['staff', 'cancellation']) assert.deepEqual([...new Set(hrefs.filter((x) => x.startsWith(`/events/${PRODUCTION}/${tab}`)))], [`/events/${PRODUCTION}/${tab}?round=${id}`], startsAt);
  }
});

test('ET-17 ⑨ 승인 뒤 더해 아직 승인 전인 회차만 그렇게 표시한다', async (t) => {
  const events = [...EVENTS, eventOf(R3, '2027-02-08T08:00:00.000Z', { pending: true, saleStatus: null })];
  const s = await openOverview(t, ok(detailOf({ saleReview: 'SUBMITTED', hasPendingRevision: true, pendingRevisionFields: ['addedEvents'], events })));
  await ready(s);
  for (const r of rowsOf(s, '2/8(월) 17:00')) assert.match(textOf(r), /승인 (전|대기)/);
  for (const day of ['2/6(토) 18:00', '2/7(일) 17:00']) for (const r of rowsOf(s, day)) assert.doesNotMatch(textOf(r), /승인 (전|대기)/);
});

for (const [n, what, detail, wanted] of [
  ['⑩', '승인된 공연', detailOf(), true],
  ['⑪', '재승인을 기다리는 공연', detailOf({ saleReview: 'SUBMITTED' }), true],
  ['⑫', '승인받은 적 없는 공연', draftOf(), false],
]) {
  test(`ET-17 ${n} ${what}에는 바꾸면 다시 승인받는다는 안내가 ${wanted ? '있다' : '없다'}`, async (t) => {
    const s = await openOverview(t, ok(detail));
    await ready(s);
    assert.equal(CHANGES.test(s.shownText()), wanted, s.shownText());
  });
}
