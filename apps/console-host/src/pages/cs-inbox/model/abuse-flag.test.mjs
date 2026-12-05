// SCR-045 남용 표시(ABUSE_FLAG)·남용 제한 소명(APPEAL) 패널·이어진 승인 찾기 시험(F-06-4-console, R-T13 ①⑤, GAT-310).
// 정본: docs/design/d5-screen-blueprint.md §7.6 '남용 표시'·'소명' 행, docs/features/transfer-refund.md §11 R-T13,
// ADR-0422 결정 3·4, docs/api/openapi.yaml CsCase(category·assignee)·ApprovalRequest(BOOKING_RESTRICTION).
// 구현 전 트리에는 model/abuse-flag.ts가 없으므로 아래 import는 빈 이름공간이 되고 need()가 '이름 없음'으로 실패한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dueText } from './live.ts';

const abuse = await import('./abuse-flag.ts').catch(() => ({}));
const need = (name) => {
  assert.equal(typeof abuse[name], 'function', `abuse-flag.ts에 ${name}가 없다(계획 §4 화면)`);
  return abuse[name];
};

const CASE = {
  caseId: '0194f064-0000-7000-8000-0000000000e1',
  kind: 'ABUSE_FLAG',
  targetRef: '0194f064-0000-7000-8000-0000000000f1',
  category: 'CANCEL_COUNT',
  status: 'OPEN',
  progressDueAt: null,
  resultDueAt: '2026-12-05T05:00:00.000Z',
  dueState: 'DUE_SOON',
  assignee: null,
  version: 3,
  createdAt: '2026-12-04T05:00:00.000Z',
  resolvedAt: null,
  resultNote: null,
};

const APPEAL = {
  ...CASE,
  caseId: '0194f064-0000-7000-8000-0000000000e2',
  kind: 'APPEAL',
  targetRef: '0194f064-0000-7000-8000-0000000000f2',
  category: 'RESTRICTION',
  resultDueAt: '2026-12-08T05:00:00.000Z',
  createdAt: '2026-12-04T06:00:00.000Z',
};

const APPROVAL = (over = {}) => ({ approvalId: '0194f064-0000-7000-8000-0000000000a1', kind: 'BOOKING_RESTRICTION', targetRef: CASE.caseId, status: 'PENDING_APPROVAL', ...over });

test('R-T13 ① 남용 표시 패널은 고객 취소 수·계정 참조·확인 승인 링크를 보이고 팬 이름·전화·결제 정보는 없다', () => {
  const of = need('abuseFlagPanelOf');
  const panel = of({ ...CASE, payerName: '김피켓', phone: '010-0000-0000', bankAccount: '123-456', paymentMethod: 'CARD', ci: 'ci-secret' }, 'cs_lead', '0194f064-0000-7000-8000-0000000000d1');
  assert.ok(panel);
  assert.equal(panel.heading, '남용 표시 확인');
  assert.equal(panel.category, '고객 취소 수');
  assert.equal(panel.targetRef, CASE.targetRef);
  assert.equal(panel.fanHref, `/customers/${CASE.targetRef}`);
  assert.match(panel.guide, /지난 30일 고객 취소 50장 이상/);
  assert.match(panel.guide, /CS 책임자가 확인해야 예매 제한이 걸립니다/);
  assert.match(panel.guide, /확인 전에는 예매할 수 있습니다/);
  assert.equal(panel.dueText, dueText(CASE));
  assert.equal(panel.approvalLabel, '확인 승인 업무 열기');
  assert.equal(panel.approvalHref, '/cs/approvals/0194f064-0000-7000-8000-0000000000d1');
  assert.equal(panel.canManualAct, false);
  for (const k of ['payerName', 'phone', 'bankAccount', 'paymentMethod', 'ci', 'di', 'evidenceFile', 'accountName']) assert.equal(k in panel, false, k);
  assert.doesNotMatch(JSON.stringify(panel), /김피켓|010-0000-0000|123-456|CARD|ci-secret/);
  // 승인을 못 찾으면 목록으로 가는 fallback 링크다(승인 ID를 화면이 지어내지 않는다).
  const missing = of(CASE, 'cs_lead', null);
  assert.equal(missing.approvalHref, '/cs/approvals');
  // 남용 표시 건이 아니면 이 패널이 아니다.
  assert.equal(of({ ...CASE, kind: 'DISPUTE' }, 'cs_lead', null), null);
  assert.equal(of(null, 'cs_lead', null), null);
});

test('R-T13 ① cs_agent에게는 확인은 cs_lead가 한다는 안내만 있고 확인 단추가 없다', () => {
  const of = need('abuseFlagPanelOf');
  const agent = of(CASE, 'cs_agent', 'approval-1');
  assert.ok(agent);
  assert.equal(agent.roleNote, '확인과 제한 걸기는 CS 책임자(cs_lead)가 승인 업무에서 합니다.');
  assert.equal(agent.canManualAct, false);
  assert.notEqual(agent.canApprove, true);
  assert.notEqual(agent.canConfirm, true);
  const lead = of(CASE, 'cs_lead', 'approval-1');
  assert.equal(lead.roleNote, null);
  assert.match(lead.approvalHref, /^\/cs\/approvals\//);
  for (const role of ['operator', 'commander']) {
    const p = of(CASE, role, 'approval-1');
    assert.equal(p.roleNote, 'CS 책임자가 확인합니다.', role);
    assert.equal(p.canManualAct, false, role);
  }
  assert.equal(of(CASE, 'viewer', 'approval-1'), null);
});

test('R-T13 ⑤ 남용 소명(APPEAL·RESTRICTION·담당 없음)은 승인 업무로 넘기고 일반 해결 단추를 두지 않는다', () => {
  const of = need('abuseAppealPanelOf');
  const panel = of({ ...APPEAL, resultNote: '남용 기준 확인' }, 'cs_agent', '0194f064-0000-7000-8000-0000000000d2');
  assert.ok(panel);
  assert.equal(panel.heading, '예매 제한 소명');
  assert.match(panel.guide, /기한 안에 들어온 소명입니다/);
  assert.match(panel.guide, /CS 책임자가 승인 업무에서 합니다/);
  assert.match(panel.guide, /결정 뒤 시스템이 닫습니다/);
  assert.equal(panel.targetRef, APPEAL.targetRef);
  assert.equal(panel.approvalLabel, '소명 확인 승인 업무 열기');
  assert.equal(panel.approvalHref, '/cs/approvals/0194f064-0000-7000-8000-0000000000d2');
  assert.equal(panel.canManualAct, false);
  assert.notEqual(panel.canResolve, true);
  // FRAUD_CASE 소명은 조사관 담당이 있고 이 패널 대상이 아니다.
  assert.equal(of({ ...APPEAL, category: 'FRAUD_CASE' }, 'cs_agent', null), null);
  assert.equal(of({ ...APPEAL, category: 'FRAUD_CASE', assignee: null }, 'cs_agent', null), null);
  // 담당이 있으면 남용 제한 소명으로 보지 않는다.
  assert.equal(of({ ...APPEAL, assignee: '0194f064-0000-7000-8000-0000000000d9' }, 'cs_agent', null), null);
  assert.equal(of({ ...APPEAL, kind: 'DISPUTE' }, 'cs_agent', null), null);
  // 승인을 못 찾으면 승인 목록으로 간다.
  assert.equal(of(APPEAL, 'cs_lead', null).approvalHref, '/cs/approvals');
});

test('R-T13 ① 이어진 승인 찾기: targetRef가 같은 BOOKING_RESTRICTION만 고르고 없으면 null이다', () => {
  const of = need('relatedApprovalOf');
  const page = {
    items: [
      APPROVAL({ approvalId: 'wrong-kind', kind: 'FRAUD_ACTION' }),
      APPROVAL({ approvalId: 'wrong-target', targetRef: 'other-case' }),
      'row',
      null,
      APPROVAL({ approvalId: 'closed', status: 'DONE' }),
      APPROVAL({ approvalId: 'rejected', status: 'REJECTED' }),
      APPROVAL({ approvalId: 'hit' }),
    ],
    nextCursor: null,
  };
  assert.equal(of(page, CASE.caseId).approvalId, 'hit');
  assert.equal(of({ items: [APPROVAL({ approvalId: 'executing', status: 'EXECUTING' })] }, CASE.caseId).approvalId, 'executing');
  assert.equal(of({ items: [APPROVAL({ approvalId: 'failed', status: 'FAILED' })] }, CASE.caseId).approvalId, 'failed');
  assert.equal(of({ items: [APPROVAL({ approvalId: 'done', status: 'DONE' })] }, CASE.caseId), null);
  assert.equal(of({ items: [] }, CASE.caseId), null);
  assert.equal(of(null, CASE.caseId), null);
  // 남용 소명은 targetRef가 소명 ID다.
  assert.equal(of({ items: [{ ...APPROVAL(), targetRef: APPEAL.targetRef, approvalId: 'appeal-hit' }] }, APPEAL.targetRef).approvalId, 'appeal-hit');
});

test('IR-01 이어진 승인 찾기 대상은 ABUSE_FLAG이면 건 ID(caseId), 남용 소명이면 소명 ID(targetRef)다', () => {
  const of = need('approvalTargetOf');
  // 남용 표시 승인 업무의 targetRef는 계정이 아니라 남용 표시 건 ID(caseId)다(ops-svc abuse-restrictions).
  assert.equal(of(CASE), CASE.caseId);
  // 남용 제한 소명 승인 업무의 targetRef는 소명 ID(c.targetRef)다.
  assert.equal(of(APPEAL), APPEAL.targetRef);
  // 그 밖 건은 이어진 승인을 찾지 않는다(계획 §3.2: 남용 표시·남용 소명만).
  assert.equal(of({ ...CASE, kind: 'DISPUTE' }), null);
  assert.equal(of({ ...APPEAL, category: 'FRAUD_CASE' }), null);
  assert.equal(of({ ...APPEAL, assignee: '0194f064-0000-7000-8000-0000000000d9' }), null);
  assert.equal(of(null), null);
});

test('R-T13 ① 남용 표시·남용 소명만 이어진 승인을 찾고 사유 범주 이름은 정본 글이다', () => {
  const needs = need('needsApprovalLink');
  assert.equal(needs(CASE), true);
  assert.equal(needs(APPEAL), true);
  assert.equal(needs({ ...APPEAL, category: 'FRAUD_CASE' }), false);
  assert.equal(needs({ ...APPEAL, assignee: '0194f064-0000-7000-8000-0000000000d9' }), false);
  assert.equal(needs({ ...CASE, kind: 'DISPUTE' }), false);
  assert.equal(needs(null), false);
  const label = need('abuseCategoryLabel');
  assert.equal(label('CANCEL_COUNT'), '고객 취소 수');
  // 모르는 범주는 원값을 그대로 두지 않는다.
  assert.equal(label('SOMETHING_NEW'), '—');
  assert.equal(label(''), '—');
  assert.equal(label(null), '—');
});
