// SCR-046 계약 조건 변경 승인 카드의 표시·판정 시험(F-07-2, d5 §7.7·§7.13, settlement §9·§10, ADR-0060).
// 서버의 2인 승인(요청자가 아닌 commander, 재인증)을 화면이 그대로 따르는지 순수 함수로 본다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { approvalSource } from '../ui/approval-source.mjs';
import { register } from 'node:module';
import { test } from 'node:test';

// .tsx 부품을 서버 그리기로 읽는 시험 갈고리(콘솔의 다른 보드 시험과 같은 것)
register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
import {
  approvalBodyOf,
  approvalEligibility,
  approvalMetaOf,
  cardActionsOf,
  contractApprovalProblemMessage,
  contractRowsOf,
  contractTermsOf,
  decisionFailureOf,
  isContractApproval,
  rejectionBodyOf,
  REJECTION_REASON_MAX,
} from './contract-approval.ts';
const { ContractApprovalActions } = await import('../ui/ContractApprovalActions.tsx');
const { ContractTermsCard } = await import('../ui/cards.tsx');
const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { MemoryRouter } = await import('react-router');
/** 카드의 이름 부품과 링크가 쓰는 캐시·라우터 */
const inApp = (element) => createElement(QueryClientProvider, { client: new QueryClient() }, createElement(MemoryRouter, null, element));

const TERMS = {
  current: { commissionRateBp: 1000, guaranteeRateBp: 1000, guaranteeKind: 'DEPOSIT', validFrom: '2026-10-01T00:00:00.000Z', validUntil: null, approvalId: null },
  requestedCommissionRateBp: 875,
  requestedGuaranteeRateBp: null,
  requestedGuaranteeKind: 'PERFORMANCE_BOND',
};

test('CON-APR ① 계약 변경 요청의 현재 값과 바꿀 값을 10,000bp=100%로 나란히 보인다', () => {
  assert.deepEqual(contractRowsOf(TERMS), [
    { label: '중개수수료율', current: '10%', requested: '8.75%', changed: true },
    { label: '계약 보증', current: '10%', requested: '10%', changed: false },
    { label: '보증 종류', current: '보증금', requested: '이행보증보험', changed: true },
  ]);
  // 바꿀 칸을 하나도 보내지 않은 요청은 서버가 422로 거절하지만, 표시 함수는 지금 값 그대로를 보인다
  assert.deepEqual(
    contractRowsOf({ current: TERMS.current, requestedCommissionRateBp: null, requestedGuaranteeRateBp: null, requestedGuaranteeKind: null }).map((r) => r.changed),
    [false, false, false],
  );
});

test('CON-APR ② 요청자 본인·다른 역할은 승인할 수 없고, 요청자가 아닌 commander만 승인한다', () => {
  const pending = { status: 'PENDING_APPROVAL', requestedBy: { adminAccountId: 'adm-1', displayName: '도윤', role: 'operator' } };
  assert.deepEqual(approvalEligibility(pending, { accountId: 'adm-2', role: 'commander' }), { canApprove: true });
  assert.deepEqual(approvalEligibility(pending, { accountId: 'adm-1', role: 'commander' }), { canApprove: false, reason: '요청한 분은 승인할 수 없습니다.' });
  for (const role of ['operator', 'cs_lead', 'cs_agent', 'viewer']) {
    const r = approvalEligibility(pending, { accountId: 'adm-2', role });
    assert.equal(r.canApprove, false, role);
    assert.match(r.reason, /승인할 수 없습니다/);
  }
  assert.equal(approvalEligibility({ ...pending, status: 'APPROVED' }, { accountId: 'adm-2', role: 'commander' }).canApprove, false);
});

test('CON-APR ③ 계약 변경만 이 카드가 다루고, 다른 승인 종류는 각자 화면이 맡는다', () => {
  assert.equal(isContractApproval({ kind: 'CONTRACT_TERMS_CHANGE', status: 'PENDING_APPROVAL' }), true);
  assert.equal(isContractApproval({ kind: 'CONTRACT_TERMS_CHANGE', status: 'APPROVED' }), false);
  assert.equal(isContractApproval({ kind: 'SETTLEMENT_ADJUSTMENT', status: 'PENDING_APPROVAL' }), false);
  assert.equal(isContractApproval({ kind: 'FRAUD_ACTION', status: 'PENDING_APPROVAL' }), false);
});

test('CON-APR ④ 승인·반려 본문을 정본 모양으로 만들고, 반려 사유가 비면 보내지 않는다', () => {
  assert.deepEqual(approvalBodyOf(), {});
  assert.deepEqual(approvalBodyOf('  '), {});
  assert.deepEqual(approvalBodyOf(' 계약 갱신 조건을 확인했습니다 '), { reason: '계약 갱신 조건을 확인했습니다' });
  assert.equal(rejectionBodyOf(''), undefined);
  assert.equal(rejectionBodyOf('   '), undefined);
  assert.equal(rejectionBodyOf('x'.repeat(REJECTION_REASON_MAX + 1)), undefined);
  assert.deepEqual(rejectionBodyOf(' 보증 종류를 다시 협의해야 합니다 '), { reason: '보증 종류를 다시 협의해야 합니다' });
});

test('CON-APR ⑤ 재인증 만료·요청자 본인·먼저 처리됨을 상태별 문구로 보인다', () => {
  assert.match(contractApprovalProblemMessage({ status: 403, type: 'reauth-required' }), /재인증이 만료/);
  assert.match(contractApprovalProblemMessage({ status: 403, type: 'approval-self-not-allowed' }), /요청한 분은 승인할 수 없습니다/);
  assert.match(contractApprovalProblemMessage({ status: 403, type: 'approval-role-required' }), /이 역할은 계약 조건 변경을 승인할 수 없습니다/);
  assert.match(contractApprovalProblemMessage({ status: 403 }), /요청한 분은 승인할 수 없습니다/);
  assert.match(contractApprovalProblemMessage({ status: 409 }), /다른 사람이 먼저 처리/);
  assert.match(contractApprovalProblemMessage({ status: 422 }), /반려는 사유가 필요/);
  assert.match(contractApprovalProblemMessage({ status: 400, type: 'invalid-query' }), /보낼 값을 확인/);
  assert.match(contractApprovalProblemMessage({ status: 503 }), /연결하지 못했습니다/);
  assert.match(contractApprovalProblemMessage({ status: 404 }), /열 수 없습니다/);
  assert.match(contractApprovalProblemMessage(new Error('network')), /보내지 못했습니다/);
  assert.match(approvalMetaOf({ requestedBy: { adminAccountId: 'adm-1', displayName: '도윤' }, requestedAt: '2026-11-24T03:00:00.000Z', dueAt: '2026-11-26T03:00:00.000Z' }), /^도윤 · 2026\.11\.24\. 12:00 KST · 기한 2026\.11\.26\. 12:00 KST$/);
});

test('CON-APR ② 카드 자격은 현재 로그인 계정으로 판정한다(IR-01): 요청자 본인은 막고 다른 commander는 연다', () => {
  const pending = { kind: 'CONTRACT_TERMS_CHANGE', status: 'PENDING_APPROVAL', requestedBy: { adminAccountId: 'adm-1', displayName: '도윤', role: 'operator' }, canApprove: false };
  assert.deepEqual(cardActionsOf(pending, { adminAccountId: 'adm-1', role: 'commander' }), { canApprove: false, canReject: false, reason: '요청한 분은 승인할 수 없습니다.' });
  assert.deepEqual(cardActionsOf({ ...pending, canApprove: true }, { adminAccountId: 'adm-2', role: 'commander' }), { canApprove: true, canReject: true });
  // 서버가 실수로 true를 줘도 commander가 아닌 역할(CS·viewer·operator)은 막는다(AC-07)
  for (const role of ['operator', 'cs_lead', 'cs_agent', 'viewer']) {
    const r = cardActionsOf({ ...pending, canApprove: true }, { adminAccountId: 'adm-2', role });
    assert.equal(r.canApprove, false, role);
    assert.equal(r.canReject, false, role);
    assert.match(r.reason, /commander/);
  }
  // 세션을 아직 읽지 못했으면 서버 판정만 따른다
  assert.deepEqual(cardActionsOf({ ...pending, canApprove: true }, null), { canApprove: true, canReject: true });
  assert.equal(cardActionsOf({ ...pending, canApprove: undefined }, null).canApprove, false);
  // 계약 조건 변경이 아닌 요청은 이 카드가 승인하지 않는다
  const other = cardActionsOf({ ...pending, kind: 'SETTLEMENT_ADJUSTMENT', canApprove: true }, { adminAccountId: 'adm-2', role: 'commander' });
  assert.equal(other.canApprove, false);
  assert.equal(other.canReject, false);
  assert.match(other.reason, /계약 조건 변경 요청이 아닙니다/);
});

test('CON-APR ① 계약 조건 응답은 지금 값·바꿀 값만 남기고, 모양이 아니면 null이다', () => {
  assert.deepEqual(contractTermsOf(TERMS), {
    current: { commissionRateBp: 1000, guaranteeRateBp: 1000, guaranteeKind: 'DEPOSIT', validFrom: '2026-10-01T00:00:00.000Z', validUntil: null, approvalId: null },
    requestedCommissionRateBp: 875,
    requestedGuaranteeRateBp: null,
    requestedGuaranteeKind: 'PERFORMANCE_BOND',
  });
  assert.equal(contractTermsOf(null), null);
  assert.equal(contractTermsOf({}), null);
  assert.equal(contractTermsOf({ requestedCommissionRateBp: 900 }), null);
});

test('CON-APR ⑤ 실패한 승인·반려는 403이면 보던 상태를 그대로 두고, 404·409면 다시 읽는다', () => {
  assert.deepEqual(decisionFailureOf({ status: 403, type: 'reauth-required' }), { text: '재인증이 만료되었거나 이미 썼습니다. 다시 본인확인한 뒤 승인해 주세요.', reload: false });
  assert.deepEqual(decisionFailureOf({ status: 403, type: 'approval-self-not-allowed' }), { text: '요청한 분은 승인할 수 없습니다. 다른 commander가 승인해야 합니다.', reload: false });
  assert.equal(decisionFailureOf({ status: 409, type: 'contract-approval-conflict' }).reload, true);
  assert.equal(decisionFailureOf({ status: 404, type: 'not-found' }).reload, true);
});

test('CON-APR ② 승인 부품을 실제로 그리면 요청자 본인은 단추가 잠기고 다른 commander는 열린다(IR-01)', () => {
  const props = { busy: false, reason: '', onReason: () => {}, rejectOpen: false, rejectReason: '', onRejectReason: () => {}, onApprove: () => {}, onToggleReject: () => {}, onReject: () => {}, rejectReady: false };
  const requester = renderToStaticMarkup(createElement(ContractApprovalActions, { ...props, actions: { canApprove: false, canReject: false, reason: '요청한 분은 승인할 수 없습니다.' } }));
  assert.ok(requester.includes('요청한 분은 승인할 수 없습니다.'));
  assert.match(requester, /<button[^>]*disabled=""[^>]*>승인<\/button>/);
  assert.match(requester, /<button[^>]*disabled=""[^>]*>반려<\/button>/);
  const other = renderToStaticMarkup(createElement(ContractApprovalActions, { ...props, actions: { canApprove: true, canReject: true } }));
  assert.doesNotMatch(other, /<button[^>]*disabled=""[^>]*>승인<\/button>/);
  assert.doesNotMatch(other, /<button[^>]*disabled=""[^>]*>반려<\/button>/);
  assert.ok(other.includes('승인'));
});

test('CON-APR ① 계약 카드를 실제로 그리면 현재 값과 바꿀 값이 나란히 보인다', () => {
  const html = renderToStaticMarkup(
    inApp(createElement(ContractTermsCard, {
      view: {
        approvalId: 'apr-1',
        kind: 'CONTRACT_TERMS_CHANGE',
        targetRef: 'promoter-1',
        amount: null,
        reasonCode: 'CONTRACT_TERMS_CHANGE',
        reasonText: '연간 갱신',
        evidenceChecked: null,
        requiredApprovals: 2,
        approvals: [],
        status: 'PENDING_APPROVAL',
        requestedBy: { adminAccountId: 'adm-1', displayName: '도윤', role: 'operator' },
        requestedAt: '2026-11-24T03:00:00.000Z',
        canApprove: true,
        dueAt: null,
        closeReason: null,
        payeeDigest: null,
        version: 1,
        contractTerms: TERMS,
      },
    })),
  );
  assert.match(html, /계약 조건 변경/);
  assert.match(html, />10%</);
  assert.match(html, />8\.75%</);
  assert.match(html, /보증금/);
  assert.match(html, /이행보증보험/);
  assert.match(html, /바꿀 값/);
});

test('CON-APR ② 계약 카드의 승인 부품은 CS·viewer·operator에게 단추 비활성과 이유를 보인다', () => {
  const base = { kind: 'CONTRACT_TERMS_CHANGE', status: 'PENDING_APPROVAL', requestedBy: { adminAccountId: 'adm-1' }, canApprove: true };
  const props = { busy: false, reason: '', onReason: () => {}, rejectOpen: false, rejectReason: '', onRejectReason: () => {}, onApprove: () => {}, onToggleReject: () => {}, onReject: () => {}, rejectReady: false };
  for (const role of ['operator', 'cs_lead', 'cs_agent', 'viewer']) {
    const actions = cardActionsOf(base, { adminAccountId: 'adm-2', role });
    const html = renderToStaticMarkup(createElement(ContractApprovalActions, { ...props, actions }));
    assert.match(html, /<button[^>]*disabled=""[^>]*>승인<\/button>/, role);
    assert.match(html, /<button[^>]*disabled=""[^>]*>반려<\/button>/, role);
    assert.ok(html.includes('이 역할은 계약 조건 변경을 승인할 수 없습니다'), role);
  }
});

test('CON-APR ⑥ 카드는 실제 승인 경로로만 나가고 SCR-046 화면에 붙는다', () => {
  const card = readFileSync(new URL('../ui/ContractApprovalCard.tsx', import.meta.url), 'utf8');
  for (const name of ['useQuery({ ...PENDING_CONTRACTS', 'createOpsApprovalRequestApproval', 'createOpsApprovalRequestRejection', 'useOpsSession(', 'cardActionsOf', 'x-reauth-token', 'ReauthDialog']) {
    assert.ok(card.includes(name), `${name} 배선이 없다`);
  }
  // 요청자의 계정을 '나'로 넘기지 않는다(IR-01)
  assert.doesNotMatch(card, /accountId:\s*selected\.requestedBy/);
  assert.match(card, /kind: \['CONTRACT_TERMS_CHANGE'\]/);
  assert.match(card, /status: \['PENDING_APPROVAL'\]/);
  assert.ok(card.includes('승인 뒤 판매 승인을 받는 공연부터'));
  // 요청자 본인 문구와 단추 잠금은 승인 부품·모델이 맡는다(CON-APR ②에서 그린다)
  const actions = readFileSync(new URL('../ui/ContractApprovalActions.tsx', import.meta.url), 'utf8');
  assert.ok(actions.includes('승인'));
  assert.ok(card.includes('ContractApprovalActions'));
  const page = readFileSync(new URL('../ui/Page.tsx', import.meta.url), 'utf8');
  assert.match(page, /<ContractApprovalCard \/>/);
  // 실제 연결 화면(운영 경로)도 계약 값을 읽어 재인증 승인·반려를 같은 길로 보낸다(AC-07·AC-08)
  const connected = approvalSource();
  for (const name of ['useOpsSession()', 'cardActionsOf', 'contractActions', 'ContractApprovalActions', 'ReauthDialog', 'X-Reauth-Token', 'decisionFailureOf']) {
    assert.ok(connected.includes(name), `${name} 배선이 없다`);
  }
  assert.match(connected, /CONTRACT_TERMS_CHANGE/);
  assert.match(connected, /createOpsApprovalRequestApproval/);
  assert.match(connected, /createOpsApprovalRequestRejection/);
});
