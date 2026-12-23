// 주소 검색 권한이 있는 문서로 여는 일을 실제 화면에서 본다(ADR-0507 결정 5, 계획 WI-05·I-9).
// 화면 안에서 옮겨 온 문서는 붙을 때 한 번 다시 열고, 두 화면으로 가는 링크는 앱 안 이동(next/link)이 아니다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DETAIL, detailOf, EDIT_PATH, eventOf, ID, NEW_PATH, nameOf, ok, openEdit, openNew, openWizard } from './wizard.test.screen.mjs';

for (const [name, open, own, other] of [
  ['등록', openNew, NEW_PATH, EDIT_PATH],
  ['고치기', openEdit, EDIT_PATH, NEW_PATH],
]) {
  test(`WI-05 ⑬ ${name}: 다른 화면에서 시작한 문서로 들어오면 붙을 때 문서를 한 번만 다시 열고, 두 화면에서 시작한 문서는 그대로 쓴다`, async (t) => {
    for (const from of ['/events', '/login', `/events/${ID}`]) assert.equal((await open(t, { from })).reloads, 1, from);
    for (const from of [own, other]) assert.equal((await open(t, { from })).reloads, 0, from);
  });
}

test('WI-05 ⑯ 미리보기 보드(?state=)와 판매 승인 화면은 다른 화면에서 들어와도 다시 열지 않는다', async (t) => {
  const state = '1단계 기본 정보';
  const board = await openWizard(t, { pathname: NEW_PATH, search: `?state=${encodeURIComponent(state)}`, from: '/events', props: { mode: 'new', path: NEW_PATH, searchParams: { state } } });
  assert.equal(board.reloads, 0);
  assert.equal((await openReview(t, 'DRAFT')).reloads, 0);
});

const openReview = (t, saleReview) => {
  const path = `/events/${ID}/sale-review`;
  const status = { title: '겨울 콘서트', saleReview, rejectionReason: null, hasApprovalHistory: false, submittedAt: null, seller: null, events: [{ eventId: eventOf().eventId, openAt: eventOf().openAt, startsAt: eventOf().startsAt, scale: null }] };
  return openWizard(t, { pathname: path, from: '/events', props: { mode: 'sale-review', eventId: ID, path, searchParams: {} }, routes: { [`GET /v1/partner/productions/${ID}/sale-review`]: ok(status), [DETAIL]: ok(detailOf()) } });
};

test('WI-05 ⑰ 판매 승인 화면에서 등록 정보로 가는 링크는 문서를 새로 연다', async (t) => {
  for (const saleReview of ['DRAFT', 'SUBMITTED']) {
    const s = await openReview(t, saleReview);
    const links = s.all((n) => n.tag === 'a' && n.getAttribute('href') === EDIT_PATH);
    assert.equal(links.length, 1, `${saleReview}: ${s.text()}`);
    assert.equal(links[0].getAttribute('data-next-link'), null, `${saleReview}: [${nameOf(links[0])}]이(가) 앱 안 이동이다`);
  }
});
