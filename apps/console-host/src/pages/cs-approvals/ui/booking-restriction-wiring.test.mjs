// SCR-046 예매 제한(BOOKING_RESTRICTION) 전용 카드·판단 판 배선 시험(F-06-4-console, R-T13 ②④, GAT-310).
// 정본: docs/design/d5-screen-blueprint.md §7.7, docs/features/transfer-refund.md §11 R-T13,
// ADR-0422 결정 4, docs/api/openapi.yaml ApprovalRequest, docs/frontend.md §2.2(생성 호출만), docs/security/asvs/transfer-refund.md(글자 노드·저장소 0).
// 시험 리뷰 RV-02·RV-03 반영: 소스 글자 대신 카드·판을 서버 그리기로 보고, generic 금액·quorum·수동 토큰·철회는
// 계획 §4의 restriction 분기 밖에서 그려지지 않는지를 값과 렌더 결과로 본다.
// 구현 전 트리에는 BookingRestrictionCard.tsx·BookingRestrictionActions.tsx·model/booking-restriction.ts가 없어
// 가져오기는 빈 이름공간이 되고 need()가 '부품 없음'으로 실패한다.
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvalSource } from './approval-source.mjs';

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
const model = await import('../model/booking-restriction.ts').catch(() => ({}));

const need = (name) => {
  assert.equal(typeof model[name], 'function', `booking-restriction.ts에 ${name}가 없다(계획 §4 화면)`);
  return model[name];
};
const component = (mod, name) => {
  assert.equal(typeof mod[name], 'function', `${name} 부품이 없다(계획 §4 화면)`);
  return mod[name];
};
const readIf = (rel) => {
  try {
    return readFileSync(new URL(rel, import.meta.url), 'utf8');
  } catch {
    return '';
  }
};
const connected = approvalSource();
const detail = readIf('./ApprovalDetail.tsx');
const decision = readIf('./BookingRestrictionDecision.tsx');
const cards = readIf('./cards.tsx');
const cardSrc = readIf('./BookingRestrictionCard.tsx');
const actionsSrc = readIf('./BookingRestrictionActions.tsx');
const modelSrc = readIf('../model/booking-restriction.ts');
const noop = () => undefined;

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
const summaryOf = (view) => need('restrictionSummaryOf')(view);
const decisionOf = (view, role) => need('restrictionDecisionOf')(view, { accountId: `acct-${role}`, role });

const renderCard = (view) =>
  renderToString(
    createElement(
      MemoryRouter,
      { initialEntries: ['/cs/approvals/0194f064-0000-7000-8000-0000000000a1'] },
      createElement(component(cardModule, 'BookingRestrictionCard'), { view, summary: summaryOf(view) }),
    ),
  );
const renderActions = (view, role, decision = decisionOf(view, role)) =>
  renderToString(
    createElement(
      MemoryRouter,
      { initialEntries: ['/cs/approvals/0194f064-0000-7000-8000-0000000000a1'] },
      createElement(component(actionsModule, 'BookingRestrictionActions'), {
        view,
        summary: summaryOf(view),
        restriction: summaryOf(view),
        decision,
        actor: { accountId: `acct-${role}`, role },
        role,
        busy: false,
        reason: '',
        rejectReason: '',
        rejectReady: false,
        onReason: noop,
        onRejectReason: noop,
        onApprove: noop,
        onReject: noop,
      }),
    ),
  );
const buttons = (html) => [...html.matchAll(/<button(\s[^>]*)?>([\s\S]*?)<\/button>/g)].map((m) => ({ attrs: m[1] ?? '', text: textOf(m[2]) }));
const enabled = (b) => !/\bdisabled\b/.test(b.attrs);
const withdrawButtons = (html) => buttons(html).filter((b) => /철회/.test(b.text));

test('R-T13 ② ConnectedPage는 BOOKING_RESTRICTION에 전용 카드·판을 쓰고 금액·일반 승인 입력을 쓰지 않는다', () => {
  assert.ok(cards.length > 0 && connected.length > 0, '승인 화면 소스가 없다');
  assert.match(cards, /import \{[^}]*\bBookingRestrictionCard\b[^}]*\} from '\.\/BookingRestrictionCard'/);
  assert.match(cards, /case 'BOOKING_RESTRICTION':[\s\S]{0,160}?<BookingRestrictionCard/);
  assert.match(connected, /from '\.\/BookingRestrictionCard'/);
  assert.match(connected, /from '\.\/BookingRestrictionActions'/);
  assert.match(connected, /restrictionSummaryOf\(/);
  assert.match(connected, /restrictionDecisionOf\(/);
  assert.match(connected, /<BookingRestrictionCard/);
  assert.match(connected, /<BookingRestrictionActions/);
  // generic quorum·증빙·수동 재인증·철회는 예매 제한 분기에서 그리지 않는다(계획 §4).
  // (누른 결과는 approval-decisions.test.mjs가 본다)
  const branches = /\{restriction \? \(\n([\s\S]*?)\n {6}\) : \(\n([\s\S]*)$/.exec(detail);
  assert.ok(branches, 'ApprovalDetail에 restriction 갈래가 없다');
  assert.match(branches[1], /<BookingRestrictionDecision /);
  for (const needle of ['quorumLabel(', 'evidenceOf(']) {
    assert.ok(branches[2].includes(needle), `${needle}가 restriction 밖 갈래에 없다`);
    assert.equal(detail.split(needle).length, 2, `${needle}가 restriction 밖에서도 그려진다`);
  }
  assert.doesNotMatch(decision, /quorumLabel\(|evidenceOf\(|철회|desk\.withdraw/);

  // 전용 카드는 제목·대상 링크·사유 범주·요청 시스템·CS 책임자 1명·기한을 보이고 generic 금액·quorum은 없다.
  const cardHtml = renderCard(BASE);
  const cardText = textOf(cardHtml);
  for (const v of ['남용 표시 확인', BASE.targetRef, BASE.reasonText, '시스템', 'CS 책임자 1명']) assert.ok(cardText.includes(v), v);
  assert.doesNotMatch(cardText, /승인 없음|0원|재인증 토큰/);
  assert.deepEqual(withdrawButtons(cardHtml), []);

  // 판단 판은 역할·상태에 따라 승인·반려를 열고, generic 금액·quorum·철회·수동 토큰을 그리지 않는다.
  const leadHtml = renderActions(BASE, 'cs_lead', { approve: true, reject: true, withdraw: false });
  const leadText = textOf(leadHtml);
  assert.doesNotMatch(leadText, /승인 없음|0원|재인증 토큰/);
  assert.deepEqual(withdrawButtons(leadHtml), []);
  const leadButtons = buttons(leadHtml);
  assert.ok(leadButtons.some((b) => /승인|확인/.test(b.text) && enabled(b)), 'cs_lead의 승인 단추가 열려 있지 않다');
  // 반려 단추는 사유를 받기 전 비활성일 수 있다(정당한 구현). 단추가 있는지만 본다.
  assert.ok(leadButtons.some((b) => /반려/.test(b.text)), 'cs_lead의 반려 단추가 없다');

  // cs_agent에게는 확인은 cs_lead가 한다는 안내만 있고, 열린 승인·반려 단추가 없다.
  const agentHtml = renderActions(BASE, 'cs_agent', { approve: false, reject: false, withdraw: false });
  assert.match(textOf(agentHtml), /CS 책임자\(cs_lead\)/);
  assert.deepEqual(buttons(agentHtml).filter((b) => /승인|확인|반려/.test(b.text) && enabled(b)), []);
  assert.doesNotMatch(textOf(agentHtml), /승인 없음|0원|재인증 토큰/);
});

test('R-T13 ④ 승인은 ReauthDialog(act APPROVAL)·X-Reauth-Token·If-Match를 쓰고 반려는 사유를 요구한다', () => {
  assert.ok(connected.length > 0 && actionsSrc.length > 0, '승인 화면 소스가 없다');
  assert.match(connected, /<ReauthDialog[^>]*\bact="APPROVAL"/);
  assert.match(connected, /'X-Reauth-Token'/);
  assert.match(connected, /ifMatchOf\(/);
  assert.match(connected, /restrictionDecisionOf\(/);
  // 승인 본문은 생성 호출 앞에서 만든다.
  const bodyAt = connected.indexOf('restrictionApproveBody(');
  assert.ok(bodyAt > 0, 'restrictionApproveBody를 부르지 않는다');
  assert.ok(connected.indexOf('createOpsApprovalRequestApproval(', bodyAt) > bodyAt, '승인 본문을 만든 뒤 승인 생성 호출을 보낸다');
  // 반려 사유 검사는 반려 생성 호출보다 앞에서 돌려보낸다(처리기 몸 안, 함수 이름에 기대지 않는다).
  const callAt = decision.indexOf('desk.reject(');
  assert.ok(callAt > 0, '반려를 보내는 곳이 없다');
  const starts = [...decision.slice(0, callAt).matchAll(/const \w+ = (?:useCallback\()?async\b/g)];
  assert.ok(starts.length > 0, '반려 호출을 담은 처리기(const … = async)가 없다');
  const before = decision.slice(starts.at(-1).index, callAt);
  const issueAt = before.lastIndexOf('restrictionRejectIssue(');
  assert.ok(issueAt >= 0, '반려 사유 검사가 생성 호출 앞에 없다');
  assert.match(before.slice(issueAt), /return;/, '사유가 비면 보내지 않고 돌아간다');
  // 반려 사유를 받는 자리와 철회 단추가 없다는 사실은 전용 판이 그린다.
  assert.match(actionsSrc, /반려 사유/);
  for (const role of ['cs_lead', 'cs_agent']) {
    const html = renderActions(BASE, role);
    assert.doesNotMatch(html, /<button[^>]*>[^<]*철회[^<]*<\/button>/, role);
    assert.doesNotMatch(textOf(html), /승인 없음|0원|재인증 토큰/, role);
  }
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

  // 서버가 준 사유 글에 태그가 섞여도 글자 노드로만 남는다(소스 모양이 아니라 렌더 결과로 본다).
  const malicious = renderCard({ ...BASE, reasonText: '취소 <img src=x onerror=alert(1)> 기준' });
  assert.doesNotMatch(malicious, /<img/);
  assert.match(malicious, /&lt;img src=x onerror=alert\(1\)&gt;/);

  // 서버 글은 글자 노드로만 그리고, 브라우저 저장소에 승인 값을 남기지 않는다.
  for (const [name, src] of [
    ['승인 업무 화면', connected],
    ['cards.tsx', cards],
    ['BookingRestrictionCard.tsx', cardSrc],
    ['BookingRestrictionActions.tsx', actionsSrc],
    ['booking-restriction.ts', modelSrc],
  ]) {
    assert.ok(src.length > 0, `${name}가 없다`);
    assert.doesNotMatch(src, /dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML/, name);
    assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|document\.cookie/, name);
  }
  // 전용 카드·판은 generic ApprovalSummary를 쓰지 않는다(금액·quorum은 generic 카드 몫).
  assert.doesNotMatch(cardSrc + actionsSrc, /ApprovalSummary/);
});
