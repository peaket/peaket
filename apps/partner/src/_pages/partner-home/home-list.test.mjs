// 공연 관리의 거르기·0건·더 보기·따로 다시 읽기(SCR-062, d5 §6.2, ADR-0520 결정 1). 계획 FEAT-partner-event-truth-2026-12-23 ET-13~ET-16.
// 콘솔의 /events를 실제로 연다. 목록의 커서와 쿼리 이름은 openapi listPartnerProductions의 것이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flat, held, isOff, nameOf, ok, optionsOf, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { alertsShown, button, buttons, contractOf, everSaid, field, says, squash } from '../../shared/lib/render.test.auth.mjs';
import { asked, choose, inMain, openPage, select, selects, shownChoice } from '../../shared/lib/render.test.event.mjs';

const LIST = 'GET /v1/partner/productions';
const TODO = 'GET /v1/partner/todo-summary';
const NONE = '등록한 공연이 없습니다';
const NO_MATCH = '조건에 맞는 공연이 없습니다';
const LOADING = /불러오(는 중|고 있습니다)|읽는 중/;

const idOf = (n) => `0190f3a1-7c2e-7a00-8000-0000000003${String(n).padStart(2, '0')}`;
const summary = (n, over = {}) => ({ productionId: idOf(n), title: `공연 ${n}호`, eventCount: 2, saleReview: 'APPROVED', hasApprovalHistory: true, rejectionReason: null, suspensionReasonCode: null, firstOpenAt: '2027-01-10T11:00:00.000Z', saleStatus: 'UPCOMING', pgPrimary: 'TOSS', payoutHoldReason: null, ...over });
const page = (items, nextCursor = null) => ok({ items, nextCursor });
const todo = (over = {}) => ok({ asOf: '2026-12-23T00:00:00.000Z', rejectedSaleReviewCount: 0, settlementDisputeDueCount: 2, settlementDisputeEarliestDueAt: '2026-12-24T09:00:00.000Z', openGateFlagCount: 3, pendingStaffInvitationCount: 5, ...over });

const DRAFTS = 'GET /v1/partner/drafts';
const openHome = (t, { list = page([summary(1), summary(2)]), cards = todo(), search = '', drafts = ok({ items: [] }) } = {}) => openPage(t, { pathname: '/events', file: 'events/page.tsx', search, routes: { [LIST]: list, [TODO]: cards, [DRAFTS]: drafts } });
/** 목록 읽기마다의 쿼리. 배열은 쉼표로 이은 한 값이다(openapi explode: false). 쉼표 안의 차례는 뜻이 없어 맞춘다 */
const queries = (s) =>
  s.server.calls.filter((c) => `${c.method} ${c.path}` === LIST).map((c) => {
    const pairs = [...new URLSearchParams(c.query)];
    assert.equal(new Set(pairs.map(([k]) => k)).size, pairs.length, `같은 이름이 두 번 갔다: ${c.query}`);
    return Object.fromEntries(pairs.map(([k, v]) => [k, ['saleReview', 'saleStatus'].includes(k) ? v.split(',').toSorted().join() : v]));
  });
const CONDITIONS = ['saleReview', 'hasApprovalHistory', 'saleStatus', 'from', 'to', 'q'];
/** 조건 칸만(limit 같은 다른 칸은 보지 않는다) */
const conditionsOf = (q) => Object.fromEntries(Object.entries(q).filter(([k]) => CONDITIONS.includes(k)));
/** 표와 카드 목록에 보이는 공연의 번호. 둘을 함께 그리면 차례까지 같아야 한다 */
function listed(s) {
  const links = inMain(s, (n) => n.tag === 'a' && /^\/events\/[0-9a-f-]{36}$/.test(n.getAttribute('href') ?? ''));
  const groups = new Map();
  for (const a of links) {
    const box = a.closest('table,ul') ?? a.parent;
    groups.set(box, [...(groups.get(box) ?? []), Number(a.getAttribute('href').slice(-2))]);
  }
  const [first = [], ...rest] = [...groups.values()];
  for (const g of rest) assert.deepEqual(g, first, '표와 카드 목록이 다르다');
  return first;
}
const ready = (s) => s.until(() => listed(s).length > 0, '공연 목록');

/* ---------- ET-13 거르기 ---------- */

const REVIEWS = ['전체', '초안', '승인 대기', '재승인 대기', '승인', '반려', '변경 반려', '판매 중지'];
const SALES = ['전체', '오픈 예정', '판매 중', '매진', '판매 종료'];
const PERIODS = ['전체', '다가오는·진행 중 공연', '지난 공연'];
const filters = (s) => ['판매 승인', '판매 상태', '기간'].map((name) => shownChoice(select(s, name)));

/**
 * [ 찾기 ]를 눌러 가는 주소의 검색 값. 폼을 그대로 보내든(GET /events) 라우터로 옮기든 같은 뜻이면 된다
 */
async function search(s) {
  const find = button(s, '찾기');
  assert.equal(isOff(find), false);
  const form = find.closest('form');
  if (form && !form.props.onSubmit && !find.props.onClick) {
    assert.ok(['submit', null].includes(find.getAttribute('type')), '[찾기]가 폼을 보내지 않는다');
    assert.equal(form.getAttribute('action'), '/events');
    assert.ok([null, 'get', 'GET'].includes(form.getAttribute('method')));
    return `?${new URLSearchParams(new FormData(form))}`;
  }
  await s.click(find);
  const to = s.moves.at(-1);
  assert.match(to ?? '', /^(router:)?\/events(\?|$)/);
  return to.includes('?') ? to.slice(to.indexOf('?')) : '';
}

test('ET 준비 ⑨ 대역의 공연 목록과 할 일이 계약과 같다', async () => {
  (await contractOf('PartnerProductionPage')).parse(await page([summary(1)], 'c2')().json());
  (await contractOf('PartnerTodoSummary')).parse(await todo()().json());
});

test('ET-13 ① 세 거르기 칸에 정한 선택지가 있고, 조건이 없으면 모두 전체다', async (t) => {
  const s = await openHome(t);
  await ready(s);
  for (const [name, wanted] of [['판매 승인', REVIEWS], ['판매 상태', SALES], ['기간', PERIODS]]) assert.deepEqual(optionsOf(select(s, name)).map((o) => o.text), wanted);
  assert.deepEqual(filters(s), ['전체', '전체', '전체']);
  assert.equal(field(s, '공연명').value, '');
});

test('ET-13 ② 지금 주소의 조건이 골라져 있고, 그 조건으로 읽는다', async (t) => {
  const s = await openHome(t, { search: `?${new URLSearchParams({ saleReview: '재승인 대기', saleStatus: '매진', period: '지난 공연', q: '바다' })}` });
  await ready(s);
  assert.deepEqual(filters(s), ['재승인 대기', '매진', '지난 공연']);
  assert.equal(field(s, '공연명').value, '바다');
  const [q] = queries(s);
  assert.deepEqual([q.saleReview, q.hasApprovalHistory, q.saleStatus, q.q, typeof q.to], ['SUBMITTED', 'true', 'SOLD_OUT', '바다', 'string']);
});

test('ET-13 ③ 고르고 [ 찾기 ]를 누르면 그 조건의 주소로 가고, 그 주소는 고른 조건으로 읽는다', async (t) => {
  let to;
  await t.test('고르기', async (t2) => {
    const s = await openHome(t2, { search: `?${new URLSearchParams({ saleStatus: '매진' })}` });
    await ready(s);
    await choose(s, select(s, '판매 승인'), /^변경 반려$/);
    await choose(s, select(s, '판매 상태'), /^판매 중$/);
    await s.change(field(s, '공연명'), '섬');
    to = await search(s);
  });
  await t.test('간 주소', async (t2) => {
    const s = await openHome(t2, { search: to });
    await ready(s);
    assert.deepEqual(filters(s), ['변경 반려', '판매 중', '전체']);
    const [q] = queries(s);
    assert.deepEqual([q.saleReview, q.hasApprovalHistory, q.saleStatus, q.q, q.from, q.to], ['REJECTED', 'true', 'ALL_HELD,ON_SALE', '섬', undefined, undefined]);
  });
});

test('ET-13 ④ 화면을 연 채 주소의 조건이 바뀌면 칸도 따라 바뀐다', async (t) => {
  const s = await openHome(t, { search: `?${new URLSearchParams({ saleReview: '반려', q: '바다' })}` });
  await ready(s);
  await s.go(`?${new URLSearchParams({ saleReview: '초안', period: '지난 공연' })}`);
  await s.until(() => queries(s).length === 2, '새 조건의 목록');
  assert.deepEqual(filters(s), ['초안', '전체', '지난 공연']);
  assert.equal(field(s, '공연명').value, '');
});

for (const [n, what, list] of [['⑤', '0건', page([])], ['⑥', '실패', status(500)], ['⑦', '조건이 틀림(400)', status(400, 'validation-failed')], ['⑧', '읽는 중', held(status(500))]]) {
  test(`ET-13 ${n} ${what}이어도 거르기 칸과 [ 찾기 ]가 남고 지금 조건이 골라져 있다`, async (t) => {
    const s = await openHome(t, { list, search: `?${new URLSearchParams({ saleReview: '반려' })}` });
    await s.settle();
    assert.deepEqual(filters(s), ['반려', '전체', '전체']);
    assert.equal(isOff(button(s, '찾기')), false);
  });
}

test('ET-13 ⑨ 거르기 칸은 하나씩이고 이름으로 찾을 수 있다', async (t) => {
  const s = await openHome(t);
  await ready(s);
  for (const name of ['판매 승인', '판매 상태', '기간']) assert.equal(selects(s, name).length, 1);
  assert.deepEqual(inMain(s, (n) => n.getAttribute('role') === 'search').map((n) => nameOf(button(s, '찾기', n))), ['찾기']);
});

test('ET-13 ⑩ 판매 상태마다 그 상태만 묻고, 판매 중에는 일시 매진도 든다', async (t) => {
  for (const [name, wanted] of [['전체', undefined], ['오픈 예정', 'UPCOMING'], ['판매 중', 'ALL_HELD,ON_SALE'], ['매진', 'SOLD_OUT'], ['판매 종료', 'ENDED']]) {
    await t.test(name, async (t2) => {
      const s = await openHome(t2, { search: `?${new URLSearchParams({ saleStatus: name })}` });
      await ready(s);
      assert.equal(queries(s)[0].saleStatus, wanted);
    });
  }
});

/* ---------- ET-14 0건 ---------- */

test('ET-14 ① 조건이 있는데 0건이면 맞는 공연이 없다고 하고 [ 조건 지우기 ]를 준다', async (t) => {
  for (const q of [{ saleReview: '반려' }, { saleStatus: '매진' }, { period: '지난 공연' }, { q: '없는 공연' }]) {
    await t.test(JSON.stringify(q), async (t2) => {
      const s = await openHome(t2, { list: page([]), search: `?${new URLSearchParams(q)}` });
      await says(s, NO_MATCH);
      assert.equal(everSaid(s, NONE), false);
      const clear = button(s, '조건 지우기');
      if (clear.tag === 'a') return assert.equal(clear.getAttribute('href'), '/events');
      await s.click(clear);
      assert.match(s.moves.at(-1), /^(router:)?\/events\??$/);
    });
  }
});

test('ET-14 ② 조건이 없고 0건일 때만 등록한 공연이 없다고 한다. 모두 전체로 찾은 것과 화면 설정은 조건이 아니다', async (t) => {
  for (const q of ['', '?saleReview=전체&saleStatus=전체&period=전체&q=', '?theme=dark']) {
    await t.test(q || '(없음)', async (t2) => {
      const s = await openHome(t2, { list: page([]), search: q });
      await says(s, NONE);
      assert.equal(everSaid(s, NO_MATCH), false);
      assert.equal(buttons(s, '조건 지우기').length, 0);
      assert.ok(buttons(s, '새 공연 등록').length > 0);
    });
  }
});

test('ET-14 ③ 읽는 중이거나 읽지 못했으면 없다고 하지 않는다', async (t) => {
  const answer = held(status(500));
  const s = await openHome(t, { list: answer, search: `?${new URLSearchParams({ q: '바다' })}` });
  await says(s, LOADING);
  answer.release();
  await s.until(() => alertsShown(s) !== '', '실패');
  for (const words of [NONE, NO_MATCH]) assert.equal(everSaid(s, words), false);
});

/* ---------- ET-15 더 보기 ---------- */

const MORE = /더 보기/;
const CONDITION = `?${new URLSearchParams({ saleReview: '승인', saleStatus: '판매 중', period: '다가오는·진행 중 공연', q: '공연' })}`;

test('ET-15 ① 다음 쪽이 있으면 [ 더 보기 ]가 같은 조건과 커서로 뒤에 이어 붙이고, 끝나면 사라진다. 두 번 눌러도 한 번만 간다', async (t) => {
  const s = await openHome(t, { list: page([summary(1), summary(2)], 'bz0y'), search: CONDITION });
  await ready(s);
  assert.deepEqual(listed(s), [1, 2]);
  const next = held(page([summary(3)]));
  s.server.routes[LIST] = next;
  const more = button(s, MORE);
  await Promise.all([s.click(more), s.click(more)]);
  for (const b of buttons(s, MORE)) await s.click(b);
  assert.equal(queries(s).length, 2);
  assert.deepEqual(listed(s), [1, 2], '더 읽는 동안 앞 목록이 사라졌다');
  const [first, second] = queries(s);
  assert.deepEqual(second, { ...first, cursor: 'bz0y' });
  next.release();
  await s.until(() => listed(s).length === 3, '이어 붙임');
  assert.deepEqual(listed(s), [1, 2, 3]);
  assert.equal(buttons(s, MORE).length, 0);
  assert.equal(asked(s, TODO), 1, '할 일까지 다시 읽었다');
});

test('ET-15 ② 다음 쪽이 없으면 [ 더 보기 ]가 없다', async (t) => {
  const s = await openHome(t);
  await ready(s);
  assert.equal(buttons(s, MORE).length, 0);
});

test('ET-15 ③ 실패하면 앞 목록은 그대로고 알리며, 다시 누르면 같은 커서로 이어진다', async (t) => {
  const s = await openHome(t, { list: page([summary(1)], 'bz0y') });
  await ready(s);
  s.server.routes[LIST] = status(500);
  await s.click(button(s, MORE));
  await s.until(() => alertsShown(s) !== '', '실패');
  assert.deepEqual(listed(s), [1]);
  s.server.routes[LIST] = page([summary(2)]);
  await s.click(buttons(s, /더 보기|다시/).at(-1));
  await s.until(() => listed(s).length === 2, '이어 붙임');
  assert.deepEqual([listed(s), alertsShown(s)], [[1, 2], '']);
  assert.deepEqual(queries(s).map((q) => q.cursor), [undefined, 'bz0y', 'bz0y']);
});

test('ET-15 ④ 그사이 순서가 밀려 같은 공연이 또 와도 한 번만 보인다', async (t) => {
  const s = await openHome(t, { list: page([summary(1), summary(2)], 'bz0y') });
  await ready(s);
  s.server.routes[LIST] = page([summary(2), summary(3)], 'bz0z');
  await s.click(button(s, MORE));
  await s.until(() => listed(s).includes(3), '이어 붙임');
  assert.deepEqual(listed(s), [1, 2, 3]);
  s.server.routes[LIST] = page([summary(4)]);
  await s.click(button(s, MORE));
  await s.until(() => listed(s).includes(4), '셋째 쪽');
  assert.deepEqual([listed(s), queries(s).at(-1).cursor], [[1, 2, 3, 4], 'bz0z']);
});

test('ET-15 ⑤ 더 읽는 사이에 조건이 바뀌면 늦은 답을 버린다', async (t) => {
  const s = await openHome(t, { list: page([summary(1)], 'bz0y') });
  await ready(s);
  const late = held(page([summary(9)]));
  s.server.routes[LIST] = late;
  await s.click(button(s, MORE));
  s.server.routes[LIST] = page([summary(5)], 'bz1y');
  await s.go(`?${new URLSearchParams({ saleReview: '초안' })}`);
  await s.until(() => listed(s).includes(5), '새 조건의 목록');
  late.release();
  await s.settle();
  assert.deepEqual(listed(s), [5]);
  // 새 조건의 커서로 이어 읽는다
  s.server.routes[LIST] = page([summary(6)]);
  await s.click(button(s, MORE));
  await s.until(() => listed(s).includes(6), '새 조건의 다음 쪽');
  assert.deepEqual([listed(s), queries(s).at(-1).cursor, queries(s).at(-1).saleReview], [[5, 6], 'bz1y', 'DRAFT']);
});

test('ET-15 ⑥ 조건이 바뀌면 앞 조건의 늦은 첫 답도 버린다', async (t) => {
  const late = held(page([summary(9)]));
  const s = await openHome(t, { list: late, search: `?${new URLSearchParams({ q: '바다' })}` });
  s.server.routes[LIST] = page([summary(5)]);
  await s.go(`?${new URLSearchParams({ q: '섬' })}`);
  await s.until(() => listed(s).includes(5), '새 조건의 목록');
  late.release();
  await s.settle();
  assert.deepEqual(listed(s), [5]);
});

/* ---------- ET-16 할 일 ---------- */

const LABELS = ['반려된 판매 승인', '정산 이의 기한', '미처리 이상 표시', '수락 안 한 스태프 초대'];
/** 할 일 카드 하나: 그 이름을 담고 다른 카드의 이름은 담지 않은 가장 큰 자리 */
function card(s, label) {
  let [box] = inMain(s, (n) => squash(textOf(n)) === label);
  assert.ok(box, `할 일 '${label}'이(가) 없다: ${s.shownText()}`);
  while (box.parent && !LABELS.some((l) => l !== label && textOf(box.parent).includes(l))) box = box.parent;
  return box;
}
const linksIn = (box) => flat(box).filter((n) => n.tag === 'a');

test('ET-16 ① 목록만 실패하면 목록만 다시 읽는다. 문서를 새로 열지 않고 할 일은 그대로다', async (t) => {
  const s = await openHome(t, { list: status(500) });
  await s.until(() => alertsShown(s) !== '', '실패');
  assert.match(textOf(card(s, LABELS[2])), /3건/);
  s.server.routes[LIST] = page([summary(1)]);
  const followed = await s.click(buttons(s, /다시/)[0]);
  assert.equal(followed, null, '화면을 통째로 다시 연다');
  await ready(s);
  assert.deepEqual([asked(s, LIST), asked(s, TODO), s.moves, alertsShown(s)], [2, 1, [], '']);
});

test('ET-16 ② 할 일만 실패하면 할 일만 다시 읽는다. 목록은 그대로다', async (t) => {
  const s = await openHome(t, { cards: status(500) });
  await ready(s);
  await says(s, /할 일을 (불러오|읽)지 못했습니다/);
  s.server.routes[TODO] = todo();
  const followed = await s.click(buttons(s, /다시/)[0]);
  assert.equal(followed, null, '화면을 통째로 다시 연다');
  await s.until(() => s.shownText().includes(LABELS[0]), '할 일');
  assert.deepEqual([asked(s, LIST), asked(s, TODO), listed(s), s.moves], [1, 2, [1, 2], []]);
  assert.doesNotMatch(s.shownText(), /할 일을 (불러오|읽)지 못했습니다/);
});

test('ET-16 ③ 반려가 1건 이상이면 카드에서 반려된 공연의 목록으로 간다', async (t) => {
  let href;
  await t.test('카드', async (t2) => {
    const s = await openHome(t2, { cards: todo({ rejectedSaleReviewCount: 1 }) });
    await says(s, LABELS[0]);
    const links = linksIn(card(s, LABELS[0]));
    assert.equal(links.length, 1);
    href = links[0].getAttribute('href');
    assert.match(href, /^\/events\?/);
  });
  await t.test('간 목록', async (t2) => {
    const s = await openHome(t2, { search: href.slice(href.indexOf('?')) });
    await ready(s);
    // 할 일은 처음 반려와 변경 반려를 함께 센다(openapi getPartnerTodoSummary)
    assert.deepEqual(conditionsOf(queries(s)[0]), { saleReview: 'REJECTED' });
    assert.equal(filters(s)[0], '반려');
  });
});

for (const [n, what, count] of [['④', '0건', 0], ['⑤', '확인할 수 없음', null]]) {
  test(`ET-16 ${n} 반려가 ${what}이면 갈 곳이 없으니 링크도 없다`, async (t) => {
    const s = await openHome(t, { cards: todo({ rejectedSaleReviewCount: count }) });
    await says(s, LABELS[0]);
    const box = card(s, LABELS[0]);
    assert.equal(linksIn(box).length, 0);
    assert.ok(textOf(box).includes(what));
  });
}

test('ET-16 ⑥ 나머지 셋은 링크 없이 공연의 어느 탭에서 보는지 적는다', async (t) => {
  const s = await openHome(t, { cards: todo({ rejectedSaleReviewCount: 1 }) });
  await says(s, LABELS[1]);
  for (const [label, tab] of [[LABELS[1], /정산·명단/], [LABELS[2], /현장/], [LABELS[3], /현장/]]) {
    const box = card(s, label);
    assert.equal(linksIn(box).length, 0, label);
    assert.match(textOf(box).replace(label, ''), tab);
    assert.match(textOf(box), /탭/);
  }
});

const draftHead = (n, over = {}) => ({ draftId: idOf(n), title: `초안 ${n}`, step: 3, productionId: null, hasSeatmap: true, version: 1, updatedAt: '2026-12-27T05:20:00.000Z', expiresAt: '2027-03-27T05:20:00.000Z', ...over });

test("ADR-0607 PD-60 '작성 중'에 내 계정의 임시저장을 보이고, 새 공연과 공연의 좌석맵은 다른 화면으로 이어지며, 지우기는 한 번 더 묻는다", async (t) => {
  const s = await openHome(t, { drafts: ok({ items: [draftHead(1), draftHead(2, { title: '', productionId: idOf(2) })] }) });
  await s.until(() => /작성 중/.test(s.text()) && /초안 1/.test(s.text()), '작성 중');
  const hrefs = s.all((n) => n.tag === 'a' && /이어서 하기/.test(nameOf(n))).map((n) => n.getAttribute('href'));
  assert.deepEqual(hrefs, [`/events/new?draft=${idOf(1)}`, `/events/${idOf(2)}/seatmap`]);
  assert.match(s.text(), /이름 없는 공연/);
  s.server.routes[`DELETE /v1/partner/drafts/${idOf(1)}`] = () => new Response(null, { status: 204 });
  await s.click(button(s, '초안 1 임시저장 삭제'));
  assert.equal(s.server.writes().length, 0);
  s.server.routes[DRAFTS] = ok({ items: [] });
  await s.click(buttons(s, /^삭제$/).at(-1));
  await s.until(() => !/작성 중/.test(s.text()), '지운 뒤');
  assert.deepEqual(s.server.writes(), [`DELETE /v1/partner/drafts/${idOf(1)}`]);
});

test("ADR-0607 PD-62 '작성 중'을 읽지 못해도 공연 목록은 보이고 그것만 다시 읽는다", async (t) => {
  const s = await openHome(t, { drafts: status(400) });
  await ready(s);
  await s.until(() => /임시저장을 불러오지 못했습니다/.test(s.text()), '실패');
  assert.deepEqual(listed(s), [1, 2]);
});

test("ADR-0607 PD-60 앞 초안을 지운 늦은 답이 그사이 연 다른 초안의 확인 창을 닫지 않는다", async (t) => {
  const s = await openHome(t, { drafts: ok({ items: [draftHead(1), draftHead(2)] }) });
  await s.until(() => /초안 2/.test(s.text()), '작성 중');
  const answer = held(() => new Response(null, { status: 204 }));
  s.server.routes[`DELETE /v1/partner/drafts/${idOf(1)}`] = answer;
  await s.click(button(s, '초안 1 임시저장 삭제'));
  await s.click(buttons(s, /^삭제$/).at(-1));
  await s.click(button(s, '취소'));
  await s.click(button(s, '초안 2 임시저장 삭제'));
  s.server.routes[DRAFTS] = ok({ items: [draftHead(2)] });
  answer.release();
  await s.until(() => !/초안 1/.test(s.text()), '첫 초안 지움');
  assert.match(s.shownText(), /'초안 2'의 임시저장을 지웁니다/);
});

test('CIFIX-WB ⑤ 첫 화면이 읽는 주소는 모두 문서가 미리 받는다(스크립트가 붙은 뒤에야 나가는 읽기가 없다)', async (t) => {
  const s = await openHome(t);
  await s.until(() => says(s, '공연 1호'), '목록');
  const preloaded = s.all((n) => n.tag === 'link' && n.getAttribute('rel') === 'preload' && n.getAttribute('as') === 'fetch').map((n) => `GET ${new URL(n.getAttribute('href')).pathname}`);
  const read = new Set(s.server.calls.map((c) => `${c.method} ${c.path}`));
  for (const path of [LIST, TODO, DRAFTS]) {
    assert.ok(read.has(path), `${path}를 읽지 않았다`);
    assert.ok(preloaded.includes(path), `${path}를 미리 받지 않는다(받는 것: ${preloaded.join(', ')})`);
  }
  assert.equal(s.server.calls.filter((c) => `${c.method} ${c.path}` === DRAFTS).length, 1, '임시저장 목록을 두 번 읽었다');
});
