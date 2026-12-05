// SCR-046 예매 제한(BOOKING_RESTRICTION) 전용 카드·판단 판 배선 시험(F-06-4-console, R-T13 ②④, GAT-310).
// 정본: docs/design/d5-screen-blueprint.md §7.7, docs/features/transfer-refund.md §11 R-T13,
// ADR-0422 결정 4, docs/api/openapi.yaml ApprovalRequest, docs/frontend.md §2.2(생성 호출만), docs/security/asvs/transfer-refund.md(글자 노드·저장소 0).
// 구현 전 트리에는 BookingRestrictionCard.tsx·BookingRestrictionActions.tsx·model/booking-restriction.ts가 없어
// 가져오기는 빈 이름공간이 되고 need()가 '부품 없음'으로 실패한다.
import { readFileSync } from 'node:fs';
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
const cardModule = await import('./BookingRestrictionCard.tsx').catch(() => ({}));
const actionsModule = await import('./BookingRestrictionActions.tsx').catch(() => ({}));

const readIf = (rel) => {
  try {
    return readFileSync(new URL(rel, import.meta.url), 'utf8');
  } catch {
    return '';
  }
};
const connected = readIf('./ConnectedPage.tsx');
const cards = readIf('./cards.tsx');
const cardSrc = readIf('./BookingRestrictionCard.tsx');
const actionsSrc = readIf('./BookingRestrictionActions.tsx');
const modelSrc = readIf('../model/booking-restriction.ts');
const component = (name) => {
  const found = [cardModule[name], actionsModule[name]].find((v) => typeof v === 'function');
  assert.ok(found, `${name} 부품이 없다(계획 §4 화면)`);
  return found;
};
const renderCard = (view) =>
  renderToString(createElement(MemoryRouter, { initialEntries: ['/cs/approvals/0194f064-0000-7000-8000-0000000000a1'] }, createElement(component('BookingRestrictionCard'), { view })));

const BASE = {
  approvalId: '0194f064-0000-7000-8000-0000000000a1',
  kind: 'BOOKING_RESTRICTION',
  targetRef: '0194f064-0000-7000-8000-0000000000b1',
  amount: 0,
  reasonCode: 'ABUSE_FLAG',
  reasonText: '취소 남용 기준(지난 30일 고객 취소 50장) 확인',
  evidenceChecked: null,
  requiredApprovals: 1,
  approvals: [],
  status: 'PENDING_APPROVAL',
  requestedBy: { adminAccountId: 'system', displayName: null, role: 'system' },
  requestedAt: '2026-12-04T01:00:00.000Z',
  canApprove: true,
  dueAt: '2026-12-11T01:00:00.000Z',
  closeReason: null,
  payeeDigest: null,
  version: 2,
  contractTerms: null,
};
const APPEAL = { ...BASE, targetRef: '0194f064-0000-7000-8000-0000000000c1', reasonCode: 'APPEAL', reasonText: '예매 제한 소명 확인' };

test('R-T13 ② ConnectedPage는 BOOKING_RESTRICTION에 전용 카드·판을 쓰고 금액·일반 승인 입력을 쓰지 않는다', () => {
  assert.ok(cards.length > 0 && connected.length > 0, '승인 화면 소스가 없다');
  assert.match(cards, /import \{[^}]*\bBookingRestrictionCard\b[^}]*\} from '\.\/BookingRestrictionCard'/);
  assert.match(cards, /case 'BOOKING_RESTRICTION':[\s\S]{0,160}?<BookingRestrictionCard/);
  assert.match(connected, /from '\.\/BookingRestrictionCard'/);
  assert.match(connected, /from '\.\/BookingRestrictionActions'/);
  assert.match(connected, /restrictionSummaryOf\(/);
  assert.match(connected, /restrictionDecisionOf\(/);
  assert.match(connected, /<BookingRestrictionCard view=\{view\} \/>/);
  assert.match(connected, /<BookingRestrictionActions/);
  // 전용 카드 파일은 generic ApprovalSummary·금액·quorum 배지를 쓰지 않는다.
  assert.ok(cardSrc.length > 0, 'BookingRestrictionCard.tsx가 없다');
  assert.doesNotMatch(cardSrc, /ApprovalSummary/);
  assert.doesNotMatch(cardSrc, /\bamount\b|0원|quorumLabel|승인 없음/);
  // 수동 재인증 토큰 칸은 generic 갈래에만 하나 남는다(예매 제한 갈래에는 없다).
  assert.equal((connected.match(/재인증 토큰/g) ?? []).length, 1);
  assert.doesNotMatch(cardSrc + actionsSrc, /재인증 토큰/);
});

test('R-T13 ④ 승인은 ReauthDialog(act APPROVAL)·X-Reauth-Token·If-Match를 쓰고 반려는 사유를 요구한다', () => {
  assert.ok(connected.length > 0 && actionsSrc.length > 0, '승인 화면 소스가 없다');
  assert.match(connected, /<ReauthDialog[^>]*\bact="APPROVAL"/);
  assert.match(connected, /'X-Reauth-Token'/);
  assert.match(connected, /ifMatchOf\(/);
  assert.match(connected, /restrictionApproveBody\(/);
  assert.match(connected, /restrictionRejectIssue\(/);
  assert.match(connected, /restrictionDecisionOf\(/);
  // 반려 사유가 비면 보내지 않고 오류 요약으로 간다(반려 생성 호출보다 앞에서 돌려보낸다).
  const rejectAt = connected.indexOf('const reject = ');
  assert.ok(rejectAt > 0, '반려 처리기를 찾지 못했다');
  const rejectSrc = connected.slice(rejectAt, rejectAt + 5_000);
  const issueAt = rejectSrc.indexOf('restrictionRejectIssue(');
  const callAt = rejectSrc.indexOf('createOpsApprovalRequestRejection(');
  assert.ok(issueAt > 0, '예매 제한 반려 사유 검사가 없다');
  assert.ok(callAt > issueAt, '반려 생성 호출보다 사유 검사가 먼저가 아니다');
  assert.match(rejectSrc.slice(issueAt, callAt), /return;/);
  assert.match(actionsSrc, /반려 사유\(필수\)/);
  assert.match(actionsSrc, /disabled=\{busy \|\| !rejectReady\}/);
  // 역할 안내: cs_lead가 아니면 확인은 cs_lead만 한다고 말한다.
  assert.match(actionsSrc, /cs_lead/);
  // 철회 단추는 두지 않는다(요청자가 시스템).
  assert.doesNotMatch(cardSrc + actionsSrc, /철회/);
});

test('R-T13 ② 서버가 그린 전용 카드·판은 글자 노드이고 브라우저 저장소·innerHTML이 없다', () => {
  const abuse = renderCard(BASE);
  const abuseText = textOf(abuse);
  for (const v of ['남용 표시 확인', BASE.targetRef, BASE.reasonText, '시스템', 'CS 책임자 1명']) assert.ok(abuseText.includes(v), v);
  assert.match(abuseText, /12\. 11\. 10:00/);
  assert.deepEqual(anchors(abuse).filter((a) => a.href === `/cs/inbox/${BASE.targetRef}`).map((a) => a.text), ['남용 표시 건 열기']);
  assert.doesNotMatch(abuseText, /0원|승인 없음/);
  assert.doesNotMatch(abuseText, /김피켓|010-0000-0000|123-456/);
  assert.doesNotMatch(abuse, /<script/i);

  const appeal = renderCard(APPEAL);
  const appealText = textOf(appeal);
  for (const v of ['예매 제한 소명', APPEAL.targetRef, '시스템', 'CS 책임자 1명']) assert.ok(appealText.includes(v), v);
  assert.deepEqual(anchors(appeal).filter((a) => a.href === '/cs/inbox?kind=APPEAL').map((a) => a.text), ['소명 건 목록 열기']);
  assert.match(appealText, /30일 제한/);
  assert.match(appealText, /소명 기한 3일/);
  assert.match(appealText, /실제 값은 승인 뒤/);

  // 서버 글은 글자 노드로만 그리고, 브라우저 저장소에 승인 값을 남기지 않는다.
  for (const [name, src] of [
    ['ConnectedPage.tsx', connected],
    ['cards.tsx', cards],
    ['BookingRestrictionCard.tsx', cardSrc],
    ['BookingRestrictionActions.tsx', actionsSrc],
    ['booking-restriction.ts', modelSrc],
  ]) {
    assert.ok(src.length > 0, `${name}가 없다`);
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML/, name);
    assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|document\.cookie/, name);
  }
  // 카드가 서버 글을 실제 글자 노드로 넣는다(문자열 보간이 태그로 해석되지 않는다).
  assert.match(cardSrc, /\{[^}]*\.reasonText[^}]*\}/);
});
