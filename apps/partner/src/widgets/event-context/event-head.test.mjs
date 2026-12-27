// 실제 공연 화면의 머리: 공연 이름·판매 승인 상태·여덟 탭(d5 §3.2·§6.3, ADR-0520 결정 2). 계획 FEAT-partner-event-truth-2026-12-23 ET-11.
// 공연 개요·판매 정책·좌석맵(휴대폰 폭)·회차 취소의 경로 페이지를 콘솔 안에서 실제로 연다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { alertsShown, buttons, says, squash } from '../../shared/lib/render.test.auth.mjs';
import { asked, CANCELLATION, DETAIL, detailOf, draftOf, eventTabs, inMain, layoutOf, LISTS, NOT_FOUND, NOT_REQUESTED, openEvent, POLICY, PRODUCTION, R1, R2, sameTabs, SEATMAP, SEATMAP_NOT_CREATED, TITLE } from '../../shared/lib/render.test.event.mjs';
import { FAN, listsOf } from '../../shared/lib/render.test.policy.mjs';

const BODY_READS = {
  [SEATMAP]: ok(layoutOf()),
  [POLICY]: ok({ rules: [], version: 1, pending: false }),
  [LISTS]: listsOf(FAN),
  [CANCELLATION(R1)]: NOT_REQUESTED,
  [CANCELLATION(R2)]: NOT_REQUESTED,
};
/** 화면, 탭 이름, 본문이 보인다는 표시, 본문만의 읽기 */
const SCREENS = [
  ['①', 'overview', '개요', /진행 단계/, []],
  ['②', 'policy', '판매 정책', /등록 규칙/, [POLICY, LISTS, SEATMAP]],
  ['③', 'seatmap', '좌석맵', /좌석맵 편집은 태블릿이나 데스크톱에서 합니다/, [SEATMAP]],
  ['④', 'cancellation', '회차 취소', /회차 취소·연기 요청/, []],
];
/** 좌석맵 화면은 배치본이 없는 것으로 연다: 있으면 캔버스에 그리는데 도우미에는 캔버스가 없다 */
const openAt = (t, tab, detail, routes = {}) => openEvent(t, tab, { routes: { ...BODY_READS, ...(tab === 'seatmap' ? { [SEATMAP]: SEATMAP_NOT_CREATED } : {}), [DETAIL]: detail, ...routes } });
const h1s = (s) => inMain(s, (n) => n.tag === 'h1').map((n) => squash(textOf(n)));
/** 정확히 이 글만 보이는 요소가 있는가 */
const badge = (s, words) => inMain(s, (n) => words.test(squash(textOf(n)))).length > 0;

for (const [n, tab, name, body] of SCREENS) {
  test(`ET-11 ${n} ${name}: 공연 이름이 제목이고, 판매 승인 상태와 여덟 탭이 있으며 지금 탭이 표시된다. 공연은 한 번만 읽는다`, async (t) => {
    const s = await openAt(t, tab, ok(detailOf()));
    await says(s, TITLE);
    await says(s, body);
    await s.settle();
    assert.deepEqual(h1s(s), [TITLE]);
    assert.ok(badge(s, /^(판매 )?승인됨?$/), s.shownText());
    sameTabs(s, name);
    assert.doesNotMatch(s.shownText(), new RegExp(PRODUCTION.slice(0, 8)), '이름 대신 공연 ID가 보인다');
    assert.equal(asked(s, DETAIL), 1);
    assert.equal(alertsShown(s), '');
  });
}

for (const [n, what, over, words] of [
  ['⑤', '초안', { saleReview: 'DRAFT', hasApprovalHistory: false }, /^초안$/],
  ['⑥', '승인 대기', { saleReview: 'SUBMITTED', hasApprovalHistory: false }, /^(판매 )?승인 대기$/],
  ['⑦', '재승인 대기', { saleReview: 'SUBMITTED' }, /^재승인 대기$/],
  ['⑧', '반려', { saleReview: 'REJECTED', hasApprovalHistory: false, rejectionReason: '신고번호 누락' }, /^반려$/],
  ['⑨', '변경 반려', { saleReview: 'REJECTED', rejectionReason: '가격 근거 없음' }, /^변경 반려$/],
  ['⑩', '판매 중지', { saleReview: 'SUSPENDED', suspensionReasonCode: 'OTHER' }, /^판매 중지$/],
]) {
  test(`ET-11 ${n} 머리의 판매 승인 상태가 서버와 같다: ${what}`, async (t) => {
    for (const tab of ['policy', 'seatmap', 'cancellation', 'overview']) {
      await t.test(tab, async (t2) => {
        const s = await openAt(t2, tab, ok(detailOf(over)));
        await says(s, TITLE);
        assert.ok(badge(s, words), s.shownText());
        assert.ok(!badge(s, /^(판매 )?승인됨?$/));
      });
    }
  });
}

for (const [n, tab, name, body, reads] of SCREENS.filter(([, x]) => ['policy', 'seatmap'].includes(x)).map((x, i) => [['⑪', '⑫'][i], ...x.slice(1)])) {
  test(`ET-11 ${n} ${name}: 이름을 읽지 못하면 그렇다고 하고 다시 읽기를 준다. 탭과 본문은 쓸 수 있고, 다시 읽어도 본문은 다시 읽지 않는다`, async (t) => {
    const s = await openAt(t, tab, status(500));
    await says(s, '공연 이름을 불러오지 못했습니다');
    await says(s, body);
    sameTabs(s, name);
    const before = reads.map((r) => asked(s, r));
    assert.ok(before.every((x) => x === 1), `본문의 읽기: ${before}`);
    s.server.routes[DETAIL] = ok(detailOf());
    await s.click(buttons(s, /다시/)[0]);
    await s.until(() => h1s(s).includes(TITLE), '공연 이름');
    assert.ok(!s.shownText().includes('공연 이름을 불러오지 못했습니다'));
    assert.deepEqual(reads.map((r) => asked(s, r)), before);
    assert.equal(asked(s, DETAIL), 2);
  });
}

for (const [n, tab, name] of [['⑬', 'overview', '개요'], ['⑭', 'cancellation', '회차 취소']]) {
  test(`ET-11 ${n} ${name}: 공연을 읽지 못해도 다른 탭으로 갈 수 있고, 다시 읽을 수 있다`, async (t) => {
    const s = await openAt(t, tab, status(500));
    await s.until(() => alertsShown(s) !== '', '실패');
    sameTabs(s, name);
    assert.doesNotMatch(s.shownText(), /공연을 찾을 수 없습니다|찾을 수 없습니다/);
    s.server.routes[DETAIL] = ok(detailOf());
    await s.click(buttons(s, /다시/).find((b) => b.tag === 'button'));
    await s.until(() => h1s(s).includes(TITLE), '공연 이름');
    assert.equal(alertsShown(s), '');
    sameTabs(s, name);
  });
}

for (const [i, [, tab, name, body]] of SCREENS.entries()) {
  test(`ET-11 ${['⑮', '⑯', '⑰', '⑱'][i]} ${name}: 없는 공연(404)이면 찾을 수 없다고만 하고 탭도 본문도 보이지 않는다`, async (t) => {
    const s = await openAt(t, tab, NOT_FOUND, { [SEATMAP]: NOT_FOUND, [POLICY]: NOT_FOUND, [LISTS]: NOT_FOUND });
    await says(s, '공연을 찾을 수 없습니다');
    await s.settle();
    assert.equal(eventTabs(s).length, 0);
    assert.doesNotMatch(s.shownText().replaceAll('공연을 찾을 수 없습니다', ''), new RegExp(`${body.source}|판매 자격 명단|불러오지 못했습니다|읽지 못했습니다|저장한 좌석맵이 없습니다`));
    assert.ok(inMain(s, (n) => n.tag === 'a' && n.getAttribute('href') === '/events').length > 0, '공연 관리로 돌아갈 길이 없다');
  });
}

test('ET-11 ⑲ 공연 이름을 읽는 동안 읽지 못했다거나 없는 공연이라고 하지 않는다', async (t) => {
  let release;
  const gate = new Promise((r) => (release = r));
  const s = await openAt(t, 'policy', async () => (await gate, ok(draftOf())()));
  assert.equal(alertsShown(s), '');
  assert.doesNotMatch(s.shownText(), /불러오지 못했습니다|찾을 수 없습니다/);
  release();
  await s.until(() => h1s(s).includes(TITLE), '공연 이름');
  sameTabs(s, '판매 정책');
});
