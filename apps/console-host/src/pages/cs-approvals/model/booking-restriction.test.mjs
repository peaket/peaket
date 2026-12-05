// SCR-046 예매 제한(BOOKING_RESTRICTION) 승인 카드·판단 시험(F-06-4-console, R-T13 ②③④, GAT-310).
// 정본: docs/design/d5-screen-blueprint.md §7.7, docs/features/transfer-refund.md §11 R-T13,
// docs/adr/0422-restriction-execution-wait-dispatch-alert-abuse-flag.md 결정 3·4, docs/api/openapi.yaml ApprovalRequest.
// 구현 전 트리에는 model/booking-restriction.ts가 없으므로 아래 import는 빈 이름공간이 되고 need()가 '이름 없음'으로 실패한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const restriction = await import('./booking-restriction.ts').catch(() => ({}));
const need = (name) => {
  assert.equal(typeof restriction[name], 'function', `booking-restriction.ts에 ${name}가 없다(계획 §4 화면)`);
  return restriction[name];
};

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

const APPEAL = { ...BASE, approvalId: '0194f064-0000-7000-8000-0000000000a2', targetRef: '0194f064-0000-7000-8000-0000000000c1', reasonCode: 'APPEAL', reasonText: '예매 제한 소명 확인' };
const actor = (role, accountId = `acct-${role}`) => ({ accountId, role });

test('R-T13 ② 남용 표시 확인 카드는 대상·사유 범주·요청 시스템·CS 책임자 1명·기한을 보이고 금액·팬 개인정보는 없다', () => {
  const summary = need('restrictionSummaryOf')({ ...BASE, payerName: '김피켓', phone: '010-0000-0000', bankAccount: '123-456', targetAccountId: 'account-secret' });
  assert.ok(summary);
  assert.equal(summary.heading, '남용 표시 확인');
  assert.equal(summary.targetRef, BASE.targetRef);
  assert.equal(summary.targetHref, `/cs/inbox/${BASE.targetRef}`);
  assert.equal(summary.reasonCategory, '고객 취소 수');
  assert.equal(summary.reasonText, BASE.reasonText);
  assert.equal(summary.requesterText, '시스템');
  assert.equal(summary.confirmation, 'CS 책임자 1명');
  // 2026-12-11T01:00Z = 12월 11일 10:00 KST. 원값 ISO를 그대로 두지 않는다.
  assert.match(summary.dueText, /12\. 11\. 10:00/);
  assert.doesNotMatch(summary.dueText, /2026-12-11T01:00/);
  // 금액 0원과 generic '승인 없음' 배지는 이 카드에 없다.
  assert.equal('amount' in summary, false);
  assert.doesNotMatch(JSON.stringify(summary), /0원|승인 없음/);
  // 팬 계정 ID·이름·전화·계좌는 카드 값에 없다(승인 화면은 targetRef만 쓴다).
  assert.equal('targetAccountId' in summary, false);
  for (const k of ['payerName', 'phone', 'bankAccount', 'ci', 'di', 'paymentMethod', 'evidenceFile']) assert.equal(k in summary, false, k);
  assert.doesNotMatch(JSON.stringify(summary), /김피켓|010-0000-0000|123-456|account-secret/);
  // 확인 뒤에는 확인자를 보인다(요청자 계정이 아니라 승인자 계정 ID만).
  assert.equal(need('restrictionSummaryOf')({ ...BASE, approvals: ['0194f064-0000-7000-8000-0000000000d1'] }).confirmation, '확인자 0194f064-0000-7000-8000-0000000000d1');
  // 이 종류·두 갈래 밖은 카드가 아니다.
  assert.equal(need('restrictionSummaryOf')({ ...BASE, kind: 'FRAUD_ACTION' }), null);
  assert.equal(need('restrictionSummaryOf')({ ...BASE, reasonCode: 'OTHER' }), null);
  assert.equal(need('restrictionSummaryOf')(null), null);
});

test('R-T13 ② 소명 확인 카드는 소명 ID와 소명 건 목록 링크를 보이고 실제 기간·기한 값을 만들지 않는다', () => {
  const summary = need('restrictionSummaryOf')(APPEAL);
  assert.ok(summary);
  assert.equal(summary.heading, '예매 제한 소명 확인');
  assert.equal(summary.targetRef, APPEAL.targetRef);
  assert.equal(summary.targetHref, '/cs/inbox?kind=APPEAL');
  assert.equal(summary.reasonCategory, '소명 인정');
  assert.equal(summary.requesterText, '시스템');
  assert.equal(summary.confirmation, 'CS 책임자 1명');
  // 기간·소명 기한은 정책 문구로만 두고 실행 결과 값을 지어내지 않는다(ADR-0422 결정 4, 계획 §6 열린 질문 2).
  assert.match(summary.policyNote, /30일 제한/);
  assert.match(summary.policyNote, /소명 기한 3일/);
  assert.match(summary.policyNote, /실제 값은 승인 뒤/);
  for (const k of ['endsAt', 'appealDueAt', 'restrictionEndsAt', 'restrictionId']) assert.equal(k in summary, false, k);
  assert.doesNotMatch(JSON.stringify(summary), /endsAt|appealDueAt|restrictionEndsAt/);
  assert.doesNotMatch(JSON.stringify(summary), /2027-01|2026-12-14/);
});

test('R-T13 ② 상태별 결과 글은 PENDING·EXECUTING·DONE·FAILED(EXECUTION_DEADLINE)·REJECTED·EXPIRED를 가른다', () => {
  const of = need('restrictionSummaryOf');
  const text = (view) => of(view)?.resultText;
  assert.equal(text(BASE), '확인을 기다립니다. 확인 전에는 예매할 수 있습니다.');
  assert.equal(text(APPEAL), '소명을 기다립니다. 받아들이면 제한이 풀리고, 반려하면 유지됩니다.');
  const executing = '두 곳(queue·purchase)에 반영을 기다리는 중입니다. 반영되면 시스템이 완료로 바꿉니다.';
  assert.equal(text({ ...BASE, status: 'EXECUTING' }), executing);
  assert.equal(text({ ...APPEAL, status: 'EXECUTING' }), executing);
  assert.equal(text({ ...BASE, status: 'DONE' }), '예매 제한을 걸었습니다. 기간·소명 기한은 팬 화면의 제한 상태에 보입니다.');
  assert.equal(text({ ...APPEAL, status: 'DONE' }), '예매 제한을 풀었습니다.');
  const deadline = '처리 기한이 지나 실행하지 못했습니다. 원인을 고친 뒤 승인 기한 안에 다시 확인할 수 있습니다.';
  assert.equal(text({ ...BASE, status: 'FAILED', closeReason: 'EXECUTION_DEADLINE' }), deadline);
  assert.equal(text({ ...APPEAL, status: 'FAILED', closeReason: 'EXECUTION_DEADLINE' }), deadline);
  assert.equal(text({ ...BASE, status: 'FAILED', closeReason: null }), '실행하지 못했습니다. 원인을 고친 뒤 승인 기한 안에 다시 확인할 수 있습니다.');
  assert.equal(text({ ...APPEAL, status: 'FAILED', closeReason: 'OTHER' }), '실행하지 못했습니다. 원인을 고친 뒤 승인 기한 안에 다시 확인할 수 있습니다.');
  assert.equal(text({ ...BASE, status: 'REJECTED' }), '확인을 반려했습니다. 예매 제한은 바뀌지 않았습니다.');
  assert.equal(text({ ...APPEAL, status: 'REJECTED' }), '소명을 반려했습니다. 예매 제한은 유지됩니다.');
  assert.equal(text({ ...BASE, status: 'EXPIRED' }), '승인 기한이 지나 만료되었습니다. 남용 표시 건은 열린 채 남습니다.');
  assert.equal(text({ ...APPEAL, status: 'EXPIRED' }), '승인 기한이 지나 만료되었습니다. 소명 건은 열린 채 남습니다.');
  // 두 갈래의 같은 상태 문장이 섞이지 않고, '처리 기한' 문장은 EXECUTION_DEADLINE에만 있다.
  const all = [BASE, APPEAL].flatMap((b) => ['PENDING_APPROVAL', 'EXECUTING', 'DONE', 'FAILED', 'REJECTED', 'EXPIRED'].map((status) => text({ ...b, status, closeReason: status === 'FAILED' ? 'EXECUTION_DEADLINE' : null })));
  assert.equal(new Set(all).size, 10, '두 갈래·상태 문장이 겹친다');
  assert.equal(all.filter((s) => s.includes('처리 기한')).length, 2);
});

test('R-T13 ④ 확인·반려는 cs_lead이면서 서버 canApprove가 참이고 열린 상태일 때만이다', () => {
  const of = need('restrictionDecisionOf');
  // 반환 모양은 계획 §4가 정하지 않는다. approve·reject 값과 철회 미허용만 본다(정당한 withdraw:false를 허용한다).
  const allowed = (view, who, label) => {
    const d = of(view, who);
    assert.equal(d?.approve, true, `${label} approve`);
    assert.equal(d?.reject, true, `${label} reject`);
    assert.notEqual(d?.withdraw, true, `${label} withdraw`);
  };
  const denied = (view, who, label) => {
    const d = of(view, who);
    assert.equal(d?.approve, false, `${label} approve`);
    assert.equal(d?.reject, false, `${label} reject`);
    assert.notEqual(d?.withdraw, true, `${label} withdraw`);
  };
  allowed(BASE, actor('cs_lead'), 'cs_lead');
  for (const role of ['cs_agent', 'operator', 'commander', 'viewer', '']) denied(BASE, actor(role), role || '(빈 역할)');
  // 서버 판정(canApprove)을 화면이 덮지 않는다.
  denied({ ...BASE, canApprove: false }, actor('cs_lead'), 'canApprove=false');
  // 열린 상태: FAILED는 다시 확인할 수 있고, DONE·EXPIRED·REJECTED는 아니다.
  allowed({ ...BASE, status: 'FAILED' }, actor('cs_lead'), 'FAILED');
  for (const status of ['EXECUTING', 'DONE', 'EXPIRED', 'REJECTED', 'WITHDRAWN']) denied({ ...BASE, status }, actor('cs_lead'), status);
});

test('R-T13 ③ 반려는 사유가 비면 보내지 않고 승인 사유는 선택이다', () => {
  const issue = need('restrictionRejectIssue');
  assert.match(issue(''), /사유/);
  assert.match(issue('   '), /사유/);
  assert.equal(issue('확인 결과 근거가 부족합니다'), null);
  const body = need('restrictionApproveBody');
  assert.deepEqual(body(''), {});
  assert.deepEqual(body('   '), {});
  assert.deepEqual(body(' 취소 50장 기준을 확인했습니다 '), { reason: '취소 50장 기준을 확인했습니다' });
});

test('R-T13 ② 목록에서 targetRef가 같은 BOOKING_RESTRICTION 하나를 찾고 모르는 줄은 버린다', () => {
  const of = need('restrictionApprovalOf');
  const page = {
    items: [
      { ...BASE, approvalId: 'wrong-kind', kind: 'FRAUD_ACTION' },
      { ...BASE, approvalId: 'wrong-target', targetRef: 'other-case' },
      'row',
      null,
      { ...BASE, approvalId: 'closed', status: 'DONE' },
      { ...BASE, approvalId: 'hit' },
    ],
    nextCursor: null,
  };
  assert.equal(of(page, BASE.targetRef).approvalId, 'hit');
  assert.equal(of(page, 'missing-case'), null);
  assert.equal(of({ items: [] }, BASE.targetRef), null);
  assert.equal(of(null, BASE.targetRef), null);
  // 남용 소명도 targetRef가 소명 ID인 같은 종류라 같은 함수로 찾는다.
  assert.equal(of({ items: [{ ...APPEAL, approvalId: 'appeal-hit' }] }, APPEAL.targetRef).approvalId, 'appeal-hit');
});

test('R-T13 ④ 오류는 403 역할·재인증, 409 이미 처리·만료, 412 먼저 고침으로 읽는다', () => {
  const of = need('restrictionErrorOf');
  const P = 'https://problems.peaket.example/';
  const role = of({ status: 403, type: `${P}approval-role-required` }, 403);
  assert.equal(role.kind, 'role');
  assert.match(role.text, /CS 책임자\(cs_lead\)/);
  const reauth = of({ status: 403, type: `${P}reauth-required` }, 403);
  assert.equal(reauth.kind, 'reauth');
  assert.match(reauth.text, /재인증/);
  const notPending = of({ status: 409, type: `${P}approval-not-pending` }, 409);
  assert.equal(notPending.kind, 'not-pending');
  assert.match(notPending.text, /이미 처리|승인 대기/);
  const expired = of({ status: 409, type: `${P}approval-expired` }, 409);
  assert.equal(expired.kind, 'expired');
  assert.match(expired.text, /만료/);
  const stale = of({ status: 412, type: `${P}precondition-failed` }, 412);
  assert.equal(stale.kind, 'stale');
  assert.match(stale.text, /다시 불러/);
  assert.equal(new Set([role.kind, reauth.kind, notPending.kind, expired.kind, stale.kind]).size, 5);
});
