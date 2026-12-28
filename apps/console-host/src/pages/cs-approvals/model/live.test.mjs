// SCR-046 승인 업무 화면의 값 해석 시험(F-06-3 GAT-290·GAT-300, 시험 담당, 2026-11-26).
// 정본: docs/design/d5-screen-blueprint.md §7.7, docs/features/transfer-refund.md §7.2, docs/features/settlement.md §9,
// docs/api/openapi.yaml ApprovalRequest·PayoutBatch.payeeDigest, docs/api/guidelines.md '판·ETag'.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvalPageOf, approvalReauthText, approvalViewOf, approveBlockedWhy, approveButtonText, approveHint, approvedText, canAct, closeReasonOf, reclaimAppealStatus, errorOf, evidenceOf, ifMatchOf, kindLabel, payeeDigestOf, quorumLabel, statusOf, versionOfEtag } from './live.ts';

const BASE = {
  approvalId: '0194f063-0000-7000-8000-000000000001',
  kind: 'SETTLEMENT_ADJUSTMENT',
  targetRef: 'statement-1',
  amount: 30_000,
  reasonCode: 'OTHER',
  reasonText: '근거 메모',
  evidenceChecked: null,
  requiredApprovals: 2,
  approvals: [],
  status: 'PENDING_APPROVAL',
  requestedBy: { adminAccountId: 'admin-1', displayName: null, role: 'cs_lead' },
  requestedAt: '2026-11-26T01:00:00.000Z',
  canApprove: true,
  dueAt: null,
  closeReason: null,
  payeeDigest: null,
  version: 3,
};

test('알 수 없는 칸은 버리고 화면이 쓰는 칸만 남긴다', () => {
  const v = approvalViewOf({ ...BASE, payerName: '홍길동', phone: '010-0000-0000', bankAccount: '123-456', nested: { x: 1 }, requiredApprovals: 2, evidenceChecked: 'PHONE_VERIFICATION', version: 7 });
  assert.ok(v);
  for (const k of ['payerName', 'phone', 'bankAccount', 'nested']) assert.equal(k in v, false, k);
  assert.equal(v.approvalId, BASE.approvalId);
  assert.equal(v.amount, 30_000);
  assert.equal(v.requiredApprovals, 2);
  assert.equal(v.evidenceChecked, 'PHONE_VERIFICATION');
  assert.equal(v.version, 7);
});

test('계약 조건 변경 줄은 현재 값↔바꿀 값을 남기고, 다른 종류는 계약 값을 버린다', () => {
  const terms = { current: { commissionRateBp: 1000, guaranteeRateBp: 1000, guaranteeKind: 'DEPOSIT', validFrom: '2026-10-01T00:00:00.000Z', validUntil: null, approvalId: null }, requestedCommissionRateBp: 875, requestedGuaranteeRateBp: null, requestedGuaranteeKind: 'PERFORMANCE_BOND' };
  const contract = approvalViewOf({ ...BASE, kind: 'CONTRACT_TERMS_CHANGE', contractTerms: terms });
  assert.deepEqual(contract.contractTerms, terms);
  const other = approvalViewOf({ ...BASE, contractTerms: terms });
  assert.equal(other.contractTerms, null);
  assert.equal(approvalViewOf({ ...BASE, kind: 'CONTRACT_TERMS_CHANGE', contractTerms: null }).contractTerms, null);
});

test('1·2인 배지는 요청자 말고 필요한 승인 인원으로 읽는다', () => {
  assert.equal(quorumLabel(2), '1인 승인');
  assert.equal(quorumLabel(3), '2인 승인');
  assert.equal(quorumLabel(1), '승인 없음');
  assert.equal(quorumLabel(9), null);
});

test('증빙은 확인한 종류만 보이고 파일·내용은 보이지 않는다', () => {
  assert.equal(evidenceOf({ evidenceChecked: 'DOCUMENT:진단서', evidenceFile: 'x' }), '서류: 진단서');
  assert.equal(evidenceOf({ evidenceChecked: 'PHONE_VERIFICATION' }), '휴대폰 본인확인 대조');
  assert.equal(evidenceOf({}), null);
  assert.equal(evidenceOf({ evidenceChecked: 'OTHER' }), '확인한 증빙 있음');
});

test('필수 칸이 빠지거나 모르는 종류·상태면 그 줄을 버린다', () => {
  assert.equal(approvalViewOf(null), null);
  assert.equal(approvalViewOf({ ...BASE, approvalId: '' }), null);
  assert.equal(approvalViewOf({ ...BASE, kind: 'UNKNOWN_KIND' }), null);
  assert.equal(approvalViewOf({ ...BASE, status: 'CLOSED' }), null);
  assert.equal(approvalViewOf({ ...BASE, requiredApprovals: 9 }), null);
});

test('목록은 받은 항목만 남기고 nextCursor를 그대로 준다', () => {
  const page = approvalPageOf({ items: [BASE, { ...BASE, status: 'X' }, 'row', { ...BASE, approvalId: '0194f063-0000-7000-8000-000000000002' }], nextCursor: 'abc', secret: 1 });
  assert.equal(page.items.length, 2);
  assert.equal(page.nextCursor, 'abc');
  assert.equal('secret' in page, false);
});

test('R-T13 ② 종류 이름은 열두 가지를 한국어로 읽고 BOOKING_RESTRICTION은 예매 제한이며 모르는 값은 기타다', () => {
  assert.equal(kindLabel('SYSTEM_FAULT_REFUND'), '시스템 잘못 환불');
  assert.equal(kindLabel('DISCRETIONARY_WAIVER'), '재량 면제');
  assert.equal(kindLabel('TRANSFER_RECLAIM'), '양도 회수');
  assert.equal(kindLabel('MINOR_CONTRACT_CANCEL'), '미성년자 계약 취소');
  assert.equal(kindLabel('PAYOUT_BATCH'), '지급 묶음');
  assert.equal(kindLabel('SETTLEMENT_ADJUSTMENT'), '정산서 수기 조정');
  assert.equal(kindLabel('FRAUD_ACTION'), '부정 예매 조치');
  assert.equal(kindLabel('BOOKING_RESTRICTION'), '예매 제한');
  assert.equal(kindLabel('X'), '기타');
});

test('R-T13 재인증 글은 승인할 종류를 밝히고, 종류를 모르면 일반 글이다', () => {
  assert.match(approvalReauthText('SYSTEM_FAULT_REFUND'), /^시스템 잘못 환불 승인은/);
  assert.match(approvalReauthText('TRANSFER_RECLAIM'), /^양도 회수 승인은/);
  assert.match(approvalReauthText(undefined), /^승인은/);
  assert.doesNotMatch(approvalReauthText('SYSTEM_FAULT_REFUND'), /회차 취소/);
});

test('상태 배지는 지급·승인 공통 열 가지를 읽는다', () => {
  assert.equal(statusOf('PENDING_APPROVAL'), '승인 대기');
  assert.equal(statusOf('ESCALATED'), '상위 승인자 알림');
  assert.equal(statusOf('WITHDRAWN'), '철회');
  assert.equal(statusOf('EXPIRED'), '만료');
  assert.equal(statusOf('DONE'), '완료');
  assert.equal(statusOf('FAILED'), '실행 실패');
  assert.equal(statusOf('NEW_STATUS'), '확인 필요');
});

test('요청자·역할·상태로 승인·반려·철회 버튼을 가른다', () => {
  const asLead = canAct({ ...BASE, canApprove: true }, { accountId: 'lead-1', role: 'cs_lead' });
  assert.deepEqual(asLead, { approve: true, reject: true, withdraw: false });
  const mine = { ...BASE, requestedBy: { ...BASE.requestedBy, adminAccountId: 'lead-1' } };
  assert.deepEqual(canAct({ ...mine, kind: 'TRANSFER_RECLAIM' }, { accountId: 'lead-1', role: 'cs_lead' }), { approve: false, reject: false, withdraw: true });
  // 서버가 철회를 404로 답하는 종류에는 철회를 열지 않는다(ApprovalRouter.withdraw)
  for (const kind of ['SETTLEMENT_ADJUSTMENT', 'PAYOUT_BATCH', 'COMMANDER_ROLE_CHANGE']) assert.equal(canAct({ ...mine, kind }, { accountId: 'lead-1', role: 'cs_lead' }).withdraw, false, kind);
  const commander = canAct({ ...BASE, status: 'ESCALATED' }, { accountId: 'cmd-1', role: 'commander' });
  assert.deepEqual(commander, { approve: true, reject: true, withdraw: false });
  const done = canAct({ ...BASE, status: 'DONE' }, { accountId: 'cmd-1', role: 'commander' });
  assert.deepEqual(done, { approve: false, reject: false, withdraw: false });
  const failed = canAct({ ...BASE, status: 'FAILED', canApprove: true }, { accountId: 'cmd-1', role: 'commander' });
  assert.deepEqual(failed, { approve: true, reject: true, withdraw: false });
});

test('오류 응답을 화면 문구로 옮긴다(만료·대상 변경·자기 승인·역할·소명 기한·지문)', () => {
  assert.deepEqual(errorOf({ type: 'https://peaket.example/problems/approval-expired', status: 409 }, 409), { kind: 'expired', text: '승인 기한이 지나 만료되었습니다' });
  assert.deepEqual(errorOf({ type: 'https://peaket.example/problems/approval-target-changed', status: 409 }, 409), { kind: 'target-changed', text: '대상이 바뀌어 승인할 수 없습니다' });
  assert.deepEqual(errorOf({ type: 'https://peaket.example/problems/approval-self-not-allowed', status: 403 }, 403), { kind: 'self', text: '요청한 분은 승인할 수 없습니다' });
  assert.deepEqual(errorOf({ type: 'https://peaket.example/problems/approval-role-required', status: 403 }, 403), { kind: 'role', text: '이 업무를 승인할 역할이 아닙니다' });
  assert.deepEqual(errorOf({ type: 'https://peaket.example/problems/reclaim-appeal-window', status: 409 }, 409), { kind: 'appeal-window', text: '받은 분의 소명 기한이 지난 뒤에 승인할 수 있습니다' });
  assert.deepEqual(errorOf({ type: 'https://peaket.example/problems/payout-batch-payee-mismatch', status: 409 }, 409), { kind: 'payee-mismatch', text: '지급 대상이 바뀌었습니다. 다시 불러와 확인해 주세요' });
});

test('지급 대상 지문은 64자 소문자 16진만 받는다', () => {
  const a = 'a'.repeat(64);
  assert.equal(payeeDigestOf({ payeeDigest: a }), a);
  assert.equal(payeeDigestOf({ payeeDigest: 'A'.repeat(64) }), null);
  assert.equal(payeeDigestOf({ payeeDigest: 'a'.repeat(63) }), null);
  assert.equal(payeeDigestOf({ payeeDigest: null }), null);
});

test('F-06-3 S2a 지급 묶음 승인의 지급 대상 지문을 approvalViewOf가 버리지 않는다(회귀 guard)', () => {
  const digest = 'a'.repeat(64);
  const v = approvalViewOf({ ...BASE, kind: 'PAYOUT_BATCH', payeeDigest: digest });
  assert.ok(v);
  assert.equal(v.kind, 'PAYOUT_BATCH');
  assert.equal(v.payeeDigest, digest);
  assert.equal(payeeDigestOf(v), digest);
});

test('판은 ETag에서 읽고 If-Match 꼴로 만든다', () => {
  assert.equal(versionOfEtag('"3"'), 3);
  assert.equal(versionOfEtag(null), null);
  assert.equal(versionOfEtag('3'), null);
  assert.equal(ifMatchOf(3), '"3"');
  assert.equal(ifMatchOf(null), null);
});

// ---- F-06-3 S3 정산 승인 브리프(SCR-046, settlement §4.3·§9, d5 §7.7) ----
// 새 함수가 없으면 동적 import가 거절되어 이 시험들만 실패하고, 기존 승인 업무 시험은 그대로 돈다.
const S3_STATEMENT = '0194c000-0000-7000-8000-00000000f001';
const S3_EIGHT = ['statementId', 'status', 'grossAmount', 'refundAmount', 'commissionAmount', 'commissionVat', 'offsetAmount', 'payoutAmount'];
const s3Brief = (over = {}) => ({
  statementId: S3_STATEMENT,
  status: 'NOTIFIED',
  grossAmount: 30_000_000,
  refundAmount: 2_000_000,
  commissionAmount: 2_800_000,
  commissionVat: 280_000,
  offsetAmount: 0,
  payoutAmount: 24_920_000,
  ...over,
});

test('[ASVS v5.0.0-8.2.2] F-06-3 S3 ① settlementBriefOf는 여덟 칸만 남기고 결제사·계좌·대사 제외 결제를 버린다', async () => {
  const { settlementBriefOf } = await import('./live.ts');
  const brief = settlementBriefOf({
    ...s3Brief(),
    pg: 'TOSS',
    pgStore: 'STANDARD',
    payoutBankCode: '004',
    payoutAccountLast4: '1234',
    payoutBatchId: 'batch-0194c000',
    excludedPayments: ['pay-1:RECONCILIATION_MISMATCH'],
    kind: 'EVENT',
    eventId: 'event-1',
    revision: 2,
    disputeDueAt: '2026-11-20T06:00:00.000Z',
  });
  assert.ok(brief);
  assert.deepEqual(Object.keys(brief).sort(), [...S3_EIGHT].sort());
  for (const key of ['pg', 'pgStore', 'payoutBankCode', 'payoutAccountLast4', 'payoutBatchId', 'excludedPayments', 'kind', 'eventId', 'revision', 'disputeDueAt']) {
    assert.equal(key in brief, false, key);
  }
  assert.equal(JSON.stringify(brief).includes('1234'), false);
});

test('F-06-3 S3 ② settlementBriefOf는 음수 payoutAmount를 보존한다', async () => {
  const { settlementBriefOf } = await import('./live.ts');
  assert.equal(settlementBriefOf(s3Brief({ payoutAmount: -300_000 })).payoutAmount, -300_000);
  assert.equal(settlementBriefOf(s3Brief({ payoutAmount: 0 })).payoutAmount, 0);
});

test('F-06-3 S3 ③ 칸 누락·문자열/소수/안전 정수 밖 금액·모르는 상태·빈 statementId는 null이다', async () => {
  const { settlementBriefOf } = await import('./live.ts');
  const missing = s3Brief();
  delete missing.offsetAmount;
  const cases = [
    missing,
    s3Brief({ grossAmount: '30000000' }),
    s3Brief({ refundAmount: 2.5 }),
    s3Brief({ commissionAmount: Number.MAX_SAFE_INTEGER + 1 }),
    s3Brief({ grossAmount: -1 }),
    s3Brief({ status: 'PENDING_APPROVAL' }),
    s3Brief({ status: '' }),
    s3Brief({ statementId: '' }),
    null,
    'brief',
  ];
  for (const [i, raw] of cases.entries()) assert.equal(settlementBriefOf(raw), null, `case ${i}`);
});

test('F-06-3 S3 ④ 상태·사유 코드 라벨이 열 상태·여덟 코드를 덮고 모르는 값을 닫는다', async () => {
  const { adjustmentReasonLabel, statementStatusLabel } = await import('./live.ts');
  for (const status of ['CALCULATED', 'NOTIFIED', 'DISPUTED', 'CONFIRMED', 'HELD', 'SCHEDULED', 'FAILED', 'PAID', 'CARRIED_OVER', 'SUPERSEDED']) {
    const label = statementStatusLabel(status);
    assert.ok(label.length > 0, status);
    assert.notEqual(label, status, status);
  }
  assert.equal(statementStatusLabel('UNKNOWN'), '상태 확인 필요');
  for (const code of ['GROSS_AMOUNT', 'REFUND_AMOUNT', 'COMMISSION', 'OFFSET', 'OTHER', 'LEDGER_ERROR', 'CONTRACT_CORRECTION', 'AGREED_DEDUCTION']) {
    const label = adjustmentReasonLabel(code);
    assert.ok(label.length > 0, code);
    assert.notEqual(label, code, code);
  }
  assert.equal(adjustmentReasonLabel('UNKNOWN'), '기타');
  assert.equal(adjustmentReasonLabel(null), '기타');
});

test('양도 회수의 받은 분 소명을 읽고, 글을 읽지 못했거나 소명 기한이 지나지 않았으면 승인을 막는다(ADR-0623)', () => {
  const raw = { approvalId: 'a', kind: 'TRANSFER_RECLAIM', targetRef: 't', status: 'PENDING_APPROVAL', requiredApprovals: 2, requestedBy: { adminAccountId: 'x', role: 'cs_lead' } };
  const appeal = { noticeSent: true, dueAt: '2026-12-29T01:00:00.000Z', submittedAt: '2026-12-28T02:00:00.000Z', body: '친구에게 받았습니다', bodyUnavailable: false };
  const of = (over) => approvalViewOf({ ...raw, reclaimAppeal: { ...appeal, ...over } });
  assert.deepEqual(of({}).reclaimAppeal, appeal);
  const why = (over, at) => approveBlockedWhy({ ...of(over), canApprove: true }, { accountId: 'commander-1', role: 'commander' }, Date.parse(at));
  const dueAt = appeal.dueAt;
  assert.equal(why({}, dueAt), null);
  assert.equal(why({}, '2026-12-29T00:59:59.999Z'), '받은 분의 소명 기한(12. 29. 10:00 KST)이 지난 뒤에 승인할 수 있습니다');
  assert.match(why({ body: null, bodyUnavailable: true }, dueAt), /소명 글을 읽지 못해/);
  assert.match(why({ noticeSent: false, dueAt: null }, dueAt), /아직 알리지 못했습니다/);
  assert.equal(reclaimAppealStatus(of({}).reclaimAppeal), '소명을 냈습니다');
  assert.equal(reclaimAppealStatus(of({ submittedAt: null }).reclaimAppeal), '아직 내지 않았습니다');
  assert.match(reclaimAppealStatus(of({ noticeSent: false }).reclaimAppeal), /아직 알리지 못했습니다/);
  assert.equal(approvalViewOf(raw).reclaimAppeal, null);
  assert.equal(approvalViewOf({ ...raw, kind: 'DISCRETIONARY_WAIVER', reclaimAppeal: appeal }).reclaimAppeal, null);
});

test('예매 제한 소명 글을 읽고, 읽지 못하면 판단을 막는다(ADR-0625)', async () => {
  const { restrictionDecisionOf } = await import('./booking-restriction.ts');
  const raw = { ...BASE, kind: 'BOOKING_RESTRICTION', reasonCode: 'APPEAL', requiredApprovals: 1 };
  const of = (restrictionAppeal) => approvalViewOf({ ...raw, restrictionAppeal });
  const read = of({ submittedAt: '2026-12-28T02:00:00.000Z', body: '일정이 바뀌었습니다', bodyUnavailable: false });
  assert.equal(read.restrictionAppeal.body, '일정이 바뀌었습니다');
  const actor = { accountId: 'admin-2', role: 'cs_lead' };
  assert.equal(restrictionDecisionOf(read, actor).approve, true);
  assert.deepEqual(restrictionDecisionOf(of({ submittedAt: null, body: null, bodyUnavailable: true }), actor), { approve: false, reject: false, withdraw: false });
  assert.equal(approvalViewOf(raw).restrictionAppeal, null);
});

test('SCR-046 ⑧ 승인을 막은 까닭은 요청자·이미 승인·권한·끝난 회수 순으로 구체적으로 말한다', () => {
  const view = (over) => approvalViewOf({ ...BASE, kind: 'TRANSFER_RECLAIM', ...over });
  const me = { accountId: 'me', role: 'commander' };
  const why = (over) => approveBlockedWhy(view(over), me, 0);
  const mine = { requestedBy: { adminAccountId: 'me', role: 'cs_lead' }, canApprove: false };
  assert.equal(why(mine), '요청한 분은 승인할 수 없습니다');
  assert.match(why({ ...mine, kind: 'PAYOUT_BATCH' }), /이 종류는 요청을 거둘 수 없으니/);
  assert.match(why({ approvals: ['me'], canApprove: false }), /^이미 승인했습니다/);
  assert.match(why({ canApprove: false }), /지금 계정으로는/);
  assert.match(why({ status: 'FAILED', closeReason: 'SKIPPED_ENTRY_STARTED' }), /결과가 같습니다/);
  assert.equal(why({ status: 'FAILED', closeReason: 'fetch failed' }), null);
  assert.match(approveBlockedWhy(view({}), null, 0), /로그인 정보/);
});

test('SCR-046 ⑧ 실행에 실패한 업무는 다시 실행한다고 단추가 말하고, 실패 까닭의 영문 오류 글은 보이지 않는다', () => {
  const failed = (over) => approvalViewOf({ ...BASE, status: 'FAILED', amount: 132_000, ...over });
  assert.equal(approveButtonText(failed({ kind: 'SYSTEM_FAULT_REFUND' })), '₩132,000 환불을 다시 실행합니다');
  assert.equal(approveButtonText(failed({ kind: 'TRANSFER_RECLAIM' })), '양도 회수를 다시 실행합니다');
  assert.equal(approveButtonText(approvalViewOf(BASE)), '승인');
  assert.deepEqual(closeReasonOf(failed({ closeReason: 'connect ECONNREFUSED 10.0.0.1:8080' })), { label: '실패한 까닭', text: '실행하는 중에 오류가 났습니다' });
  assert.equal(closeReasonOf(failed({ closeReason: 'SKIPPED_ENTRY_RECORDED' })).text, '이미 입장한 기록이 있어 회수하지 못했습니다');
  assert.deepEqual(closeReasonOf(approvalViewOf({ ...BASE, status: 'REJECTED', closeReason: '근거가 모자란다' })), { label: '반려 사유', text: '근거가 모자란다' });
  assert.equal(closeReasonOf(approvalViewOf({ ...BASE, status: 'EXPIRED', closeReason: 'TARGET_CHANGED' })).text, '대상의 상태가 바뀌어 쓸 수 없게 되었습니다');
  assert.equal(closeReasonOf(approvalViewOf(BASE)), null);
});

test('SCR-046 ⑧ 200으로 답했어도 실행 실패면 승인했다고 적지 않고, 두 번째 승인을 기다리면 그렇게 말한다', () => {
  assert.doesNotMatch(approvedText({ status: 'FAILED' }), /승인했습니다/);
  assert.match(approvedText({ status: 'PENDING_APPROVAL' }), /다른 승인자의 승인을 기다립니다/);
  assert.match(approvedText({ status: 'DONE' }), /실행까지 마쳤습니다/);
  assert.equal(approvedText(null), '승인했습니다');
  const hint = (over) => approveHint({ requiredApprovals: 3, approvals: [], status: 'PENDING_APPROVAL', ...over });
  assert.match(hint({}), /두 분의 승인이 필요합니다/);
  assert.match(hint({ approvals: ['lead-1'] }), /바로 실행됩니다/);
  assert.match(hint({ requiredApprovals: 2 }), /바로 실행됩니다/);
  assert.match(hint({ status: 'FAILED' }), /같은 승인으로 같은 대상·금액을 다시 실행합니다/);
});

test('SCR-046 ⑨ commander 역할 변경은 바뀔 역할을 읽고, 다른 종류에서는 버린다', () => {
  assert.equal(approvalViewOf({ ...BASE, kind: 'COMMANDER_ROLE_CHANGE', requestedRole: 'operator' }).requestedRole, 'operator');
  assert.equal(approvalViewOf({ ...BASE, requestedRole: 'operator' }).requestedRole, null);
});
