// SCR-045 현장 확인 건의 대조 자료와 남용 표시로 넘기기(GAT-310, R-T56 ②④⑨, ADR-0532).
// 진짜 모델과 진짜 패널을 서버 그리기로 본다. 단추를 눌러 넘기는 흐름은 띄운 콘솔에서 확인한다(docs/review/browser-check/GAT-310.md).
import { register } from 'node:module';
import assert from 'node:assert/strict';
import { test } from 'node:test';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { createElement } = await import('react');
const { MemoryRouter } = await import('react-router');
const { renderToString } = await import('react-dom/server');
const { textOf, anchors } = await import('../../dashboard/ui/live/live.test.html.mjs');
const { EntryReviewPanel, HandedOverFrom } = await import('./EntryReviewPanel.tsx');
const { entryReviewCategoryLabel, entryReviewOf, handedOverFromOf, handoverErrorOf, handoverOfferOf, handoverReasonIssue } = await import('../model/entry-review.ts');
const { BookingRestrictionActions } = await import('../../cs-approvals/ui/BookingRestrictionActions.tsx');
const { abuseFlagPanelOf } = await import('../model/abuse-flag.ts');
const { restrictionErrorOf, restrictionSummaryOf } = await import('../../cs-approvals/model/booking-restriction.ts');

const ABUSE_CASE = '0194f310-0000-7000-8000-0000000000a1';
const ACCOUNT = '0194f310-0000-7000-8000-0000000000b1';
const CASE = { caseId: '0194f310-0000-7000-8000-0000000000c1', kind: 'FLAGGED', category: 'SUSPECT', status: 'OPEN', targetRef: '0194f310-0000-7000-8000-0000000000d1' };
const REVIEW = {
  state: 'AVAILABLE',
  flagKind: 'DUPLICATE',
  flagStatus: 'SUSPECT',
  note: '<img src=x onerror=alert(1)>',
  resolvedAt: '2026-12-23T01:00:00.000Z',
  ticketId: 't',
  eventId: 'e',
  seatLabel: 'R구역 7번',
  gateZone: '동문',
  accountId: ACCOUNT,
  scans: [{ scannedAt: '2026-12-23T00:58:20.000Z', gateZone: '동문', direction: 'IN', method: 'QR', result: 'REJECT', reason: 'ALREADY_IN', keyNumber: 2, inFlag: true }],
  keys: [{ number: 2, reason: 'REISSUE', registeredAt: '2026-12-22T01:00:00.000Z', revokedAt: null, byAccount: true }],
  transfers: [{ status: 'ACCEPTED', createdAt: '2026-12-20T01:00:00.000Z', decidedAt: '2026-12-21T01:00:00.000Z' }],
};
const viewOf = (over = {}) => entryReviewOf({ entryReview: REVIEW, abuseHandover: null, ...over }, CASE);
const render = (el) => renderToString(createElement(MemoryRouter, null, el));
const panel = (view, role = 'cs_agent', c = CASE) => render(createElement(EntryReviewPanel, { view, c, role, busy: false, onReload() {}, onHandover() {} }));
const buttons = (html) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => textOf(m[1]).trim());

test('R-T56 ② 대조 자료를 글자로만 그리고 CS 담당자에게 넘기기 단추를 보인다', () => {
  const html = panel(viewOf());
  const text = textOf(html);
  for (const v of ['중복 입장', 'R구역 7번 · 동문', '거부(이미 입장)', '(이상 표시)', '키 2', '재발급', '사용 중', '대상 계정', '수락', "'확인 불가'"]) assert.ok(text.includes(v), v);
  assert.doesNotMatch(html, /<img/);
  assert.deepEqual(anchors(html).map((a) => a.href), [`/customers/${ACCOUNT}`]);
  assert.deepEqual(buttons(html), ['남용 표시로 넘기기']);
  assert.equal(entryReviewCategoryLabel(CASE), '부정 의심');
});

test('R-T56 ② 읽지 못했거나 계정을 모르면 까닭을 알리고 넘기기 단추가 없다. 건을 연 뒤 결과가 바뀌었으면 알린다', () => {
  const cut = panel(viewOf({ entryReview: { state: 'UNAVAILABLE' } }));
  assert.match(textOf(cut), /불러오지 못했습니다/);
  assert.deepEqual(buttons(cut), ['다시 불러오기']);
  const unknown = panel(viewOf({ entryReview: { ...REVIEW, accountId: null } }));
  assert.match(textOf(unknown), /계정을 찾지 못해/);
  assert.deepEqual(buttons(unknown), []);
  assert.match(textOf(panel(viewOf({ entryReview: { ...REVIEW, flagStatus: 'OK' } }))), /'정상 확인'\(으\)로 고쳤습니다/);
});

test('R-T56 ④ operator·commander와 닫힌 건에는 넘기기가 없고, cs_lead에게는 스스로 확인할 수 없다고 먼저 알린다', () => {
  for (const role of ['operator', 'commander', 'viewer', '']) assert.equal(handoverOfferOf(viewOf(), CASE, role), null, role);
  assert.equal(handoverOfferOf(viewOf(), { status: 'RESOLVED' }, 'cs_agent'), null);
  assert.deepEqual(handoverOfferOf(viewOf(), CASE, 'cs_agent'), { can: true, note: null });
  assert.match(textOf(panel(viewOf(), 'cs_lead')), /넘긴 사람은 그 표시를 확인할 수 없습니다/);
});

test('R-T56 ⑨ 넘긴 뒤에는 남용 표시 건 링크와 아직 제한되지 않았다는 안내가 보이고 단추가 없다', () => {
  const html = panel(viewOf({ abuseHandover: { caseId: ABUSE_CASE, status: 'OPEN' } }), 'cs_agent', { ...CASE, status: 'RESOLVED' });
  assert.match(textOf(html), /아직 예매는 제한되지 않았고, CS 책임자가 확인해야 제한됩니다/);
  assert.ok(anchors(html).some((a) => a.href === `/cs/inbox/${ABUSE_CASE}`));
  assert.deepEqual(buttons(html), []);
  assert.doesNotMatch(textOf(panel(viewOf({ abuseHandover: { caseId: ABUSE_CASE, status: 'RESOLVED' } }), 'cs_agent')), /아직 예매는/);
});

test('R-T56 ⑨ 다른 이상 표시 건(취소 뒤 입장)에는 이 패널이 없다', () => {
  assert.equal(entryReviewOf({ entryReview: REVIEW }, { kind: 'FLAGGED', category: 'ENTRY_AFTER_CANCEL' }), null);
  assert.equal(entryReviewCategoryLabel({ kind: 'FLAGGED', category: 'ENTRY_AFTER_CANCEL' }), null);
});

test('R-T56 ③ 사유는 1~1,000자다', () => {
  assert.equal(handoverReasonIssue('  '), '넘기는 까닭을 적어 주세요');
  assert.equal(handoverReasonIssue('😀'.repeat(1000)), null);
  assert.equal(handoverReasonIssue('😀'.repeat(1001)), '넘기는 까닭은 1,000자까지입니다');
});

test('R-T56 ⑨ 실패 글: 먼저 고친 건은 다시 불러오기를 권하고, 끊김은 바뀐 것이 없다고 말한다', () => {
  const type = (t) => `https://peaket.example/problems/${t}`;
  assert.equal(handoverErrorOf({ status: 412, type: type('precondition-failed') }).reload, true);
  assert.deepEqual(handoverErrorOf({ status: 409, type: type('case-already-resolved') }), { text: '이미 해결한 건이라 넘길 수 없습니다.', reload: true });
  assert.match(handoverErrorOf({ status: 503, type: type('dependency-unavailable') }).text, /바뀐 것은 없습니다/);
});

test('R-T56 ⑦ 남용 표시 건과 승인 카드는 현장 확인에서 넘어왔다고 보이고, 넘긴 사람의 승인 거절을 설명한다', () => {
  const p = abuseFlagPanelOf({ ...CASE, kind: 'ABUSE_FLAG', category: 'ENTRY_SUSPECT', targetRef: ACCOUNT, assignee: null, progressDueAt: null, resultDueAt: null }, 'cs_lead', null);
  assert.equal(p.category, '현장 확인 부정 의심');
  assert.doesNotMatch(p.guide, /취소 50장/);
  const approval = { kind: 'BOOKING_RESTRICTION', reasonCode: 'ABUSE_FLAG', reasonText: '현장 확인 건에서 넘김: x', targetRef: ABUSE_CASE, status: 'PENDING_APPROVAL', approvals: [], requestedAt: null, dueAt: null, closeReason: null };
  assert.equal(restrictionSummaryOf({ ...approval, requestedBy: { adminAccountId: 'a', displayName: null, role: 'cs_agent' } }).reasonCategory, '현장 확인 부정 의심');
  assert.equal(restrictionSummaryOf({ ...approval, requestedBy: { adminAccountId: 'a', displayName: null, role: 'system' } }).reasonCategory, '고객 취소 수');
  assert.match(restrictionErrorOf({ type: 'https://peaket.example/problems/approval-self-not-allowed' }, 403).text, /다른 CS 책임자/);
  const own = render(createElement(BookingRestrictionActions, { summary: restrictionSummaryOf({ ...approval, requestedBy: null }), decision: { approve: false, reject: false, withdraw: false }, role: 'cs_lead', ownRequest: true }));
  assert.match(textOf(own), /내가 넘긴 남용 표시라 확인할 수 없습니다/);
  assert.deepEqual(buttons(own), []);
  const html = render(createElement(HandedOverFrom, { items: handedOverFromOf({ handedOverFrom: [{ caseId: CASE.caseId, category: 'UNDETERMINED', resultNote: '남용 표시로 넘김: x', resolvedAt: '2026-12-23T01:00:00.000Z' }] }) }));
  assert.deepEqual(anchors(html).map((a) => [a.href, a.text]), [[`/cs/inbox/${CASE.caseId}`, '현장 확인 판단 불가']]);
});
