// R-T55 ①·② 운영 콘솔 결제 도구 모델과 승인 보기 파서 시험(FEAT-payment-ops-tools-2026-12-18, ADR-0477 결정 6, docs/features/payment.md §4.1, transfer-refund §7.2).
// model/payment-tools.ts가 없으면 import 단계에서 실패한다. 서버·브라우저 저장소는 쓰지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paymentLookupOf, paymentToolDraftOf, paymentToolDraftKey, paymentToolProblemOf, paymentOpsActionsOf } from './payment-tools.ts';
import { approvalPageOf, approvalViewOf, canAct, kindLabel } from './live.ts';
import { submissionKeyOf } from './settlement-adjustment.ts';

const TARGET = '0195f3a0-0000-7000-8000-00000000c001';
const ORDER = '0195f3a0-0000-7000-8000-00000000b001';
const CANCEL = '0195f3a0-0000-7000-8000-00000000c001';
const APPROVAL = '0195f3a0-0000-7000-8000-00000000e001';
const typeOf = (slug) => `https://peaket.example/problems/${slug}`;

const LOOKUP_RAW = {
  payment: {
    paymentId: '0195f3a0-0000-7000-8000-00000000a001',
    orderId: ORDER,
    pg: 'TOSS',
    paymentRef: 'tpk_ref_1',
    amount: 50_000,
    cancelledAmount: 10_000,
    status: 'PARTIAL_CANCELED',
    customerPhone: '010-1111-2222',
    cardNumber: '4330-****-****-1234',
  },
  cancellations: [
    {
      idemKey: `cancel-${CANCEL}`,
      attempt: 0,
      amount: 8_000,
      status: 'REQUESTED',
      expectedBalance: 40_000,
      failReason: null,
      createdAt: '2026-12-17T01:00:00.000Z',
      canceledAt: null,
      accountNumber: '110-222-333333',
      phone: '010-1111-2222',
    },
  ],
  lookup: {
    outcome: 'FOUND',
    statusNormalized: 'PARTIAL_CANCELED',
    totalAmount: 50_000,
    balanceAmount: 40_000,
    rawTruncated: false,
    cancelSummary: { known: true, successfulAmounts: [10_000], pending: false },
    raw: { orderId: ORDER, status: 'PARTIAL_CANCELED', card: '[REDACTED]' },
    phone: '010-1111-2222',
    email: 'buyer@example.com',
  },
  unknownTopLevel: 'drop',
  phone: '010-1111-2222',
};

test('R-T55 ① 결제사 조회 응답은 payment·cancellations·lookup의 안전한 칸만 남기고 원문 밖 개인정보 칸을 버린다', () => {
  const out = paymentLookupOf(LOOKUP_RAW);
  assert.ok(out);
  assert.deepEqual(Object.keys(out).sort(), ['cancellations', 'lookup', 'payment']);
  for (const key of ['customerPhone', 'cardNumber', 'phone']) assert.equal(key in out.payment, false, `payment.${key}`);
  assert.equal(out.payment.orderId, ORDER);
  assert.equal(out.payment.amount, 50_000);
  assert.equal(out.payment.cancelledAmount, 10_000);
  assert.equal(out.cancellations.length, 1);
  for (const key of ['accountNumber', 'phone']) assert.equal(key in out.cancellations[0], false, `cancel.${key}`);
  assert.equal(out.cancellations[0].idemKey, `cancel-${CANCEL}`);
  assert.equal(out.cancellations[0].amount, 8_000);
  assert.equal(out.cancellations[0].status, 'REQUESTED');
  for (const key of ['phone', 'email', 'unknownTopLevel']) {
    assert.equal(key in out, false, key);
    assert.equal(key in out.lookup, false, `lookup.${key}`);
  }
  assert.deepEqual(out.lookup.cancelSummary, { known: true, successfulAmounts: [10_000], pending: false });
  assert.equal(out.lookup.outcome, 'FOUND');
  assert.equal(out.lookup.rawTruncated, false);
  assert.deepEqual(out.lookup.raw, LOOKUP_RAW.lookup.raw);
  assert.equal(paymentLookupOf(null), null);
});

test('R-T55 ① 요청 초안은 domain enum·UUID·시도 0~3·양의 정수 금액·1~2000자 사유를 검사하고 틀린 칸 이름을 돌려준다', () => {
  const base = { domain: 'TICKET', targetId: TARGET, orderId: ORDER, cancellationId: CANCEL, attempt: '1', amount: '8000', reason: '  재전송 사유  ' };
  const ok = paymentToolDraftOf(base);
  assert.deepEqual(ok, { ok: true, domain: 'TICKET', targetId: TARGET, orderId: ORDER, cancellationId: CANCEL, attempt: 1, amount: 8_000, reason: '재전송 사유' });
  assert.equal(paymentToolDraftOf({ ...base, domain: 'GOODS' }).ok, true);
  assert.equal(paymentToolDraftOf({ ...base, domain: 'WALKUP' }).ok, true);
  assert.equal(paymentToolDraftOf({ ...base, reason: '가'.repeat(2_000) }).ok, true);

  const cases = [
    ['domain', { domain: 'EVENT' }],
    ['domain', { domain: '' }],
    ['targetId', { targetId: TARGET.toUpperCase() }],
    ['targetId', { targetId: 'not-a-uuid' }],
    ['orderId', { orderId: '' }],
    ['orderId', { orderId: '123' }],
    ['cancellationId', { cancellationId: 'xyz' }],
    ['attempt', { attempt: '-1' }],
    ['attempt', { attempt: '4' }],
    ['attempt', { attempt: '1.5' }],
    ['attempt', { attempt: 'abc' }],
    ['attempt', { attempt: '' }],
    ['amount', { amount: '0' }],
    ['amount', { amount: '-100' }],
    ['amount', { amount: '1.5' }],
    ['amount', { amount: 'abc' }],
    ['amount', { amount: '' }],
    ['reason', { reason: '' }],
    ['reason', { reason: '   ' }],
    ['reason', { reason: '가'.repeat(2_001) }],
  ];
  for (const [field, patch] of cases) {
    const out = paymentToolDraftOf({ ...base, ...patch });
    assert.equal(out.ok, false, `${field}: ${JSON.stringify(patch)}`);
    assert.equal(out.field, field, `${field}: ${JSON.stringify(patch)}`);
    assert.ok(out.text.length > 0);
  }
});

test('R-T55 ① 같은 초안이면 submissionKeyOf가 같은 Idempotency-Key를 재사용하고 초안이 바뀌면 새 키를 만든다', () => {
  let calls = 0;
  const make = () => `key-${++calls}`;
  const draft = paymentToolDraftOf({ domain: 'TICKET', targetId: TARGET, orderId: ORDER, cancellationId: CANCEL, attempt: '0', amount: '8000', reason: '사유' });
  const other = paymentToolDraftOf({ domain: 'TICKET', targetId: TARGET, orderId: ORDER, cancellationId: CANCEL, attempt: '0', amount: '8001', reason: '사유' });
  assert.equal(draft.ok, true);
  assert.equal(other.ok, true);
  const keyA = paymentToolDraftKey(draft);
  const keyB = paymentToolDraftKey(other);
  assert.equal(keyA, paymentToolDraftKey({ ...draft }));
  assert.notEqual(keyA, keyB);
  assert.match(keyA, new RegExp(CANCEL));

  const first = submissionKeyOf(null, keyA, make);
  assert.equal(first, 'key-1');
  assert.equal(submissionKeyOf({ draftKey: keyA, key: first }, keyA, make), first);
  const changed = submissionKeyOf({ draftKey: keyA, key: first }, keyB, make);
  assert.equal(changed, 'key-2');
  assert.equal(calls, 2);
});

test('R-T55 ① 오류 이름표를 사람 문구와 reload 여부로 매핑하고 서버 detail 원문을 옮기지 않는다', () => {
  const detail = '서버 원문: 계좌 110-222-333333 전화 010-1111-2222';
  const mapped = {
    'payment-ops-request-open': true,
    'payment-ops-precheck-failed': true,
    'idempotency-key-reused': true,
    'reauth-required': false,
    'approval-self-not-allowed': false,
    'approval-role-required': false,
    'dependency-unavailable': false,
  };
  const texts = new Set();
  for (const [slug, reload] of Object.entries(mapped)) {
    const out = paymentToolProblemOf({ type: typeOf(slug), detail, status: 409 }, 409);
    assert.equal(out.kind, slug, slug);
    assert.equal(out.reload, reload, slug);
    assert.ok(typeof out.text === 'string' && out.text.length > 0, slug);
    assert.equal(out.text.includes(detail), false, slug);
    assert.equal(out.text.includes('110-222-333333'), false, slug);
    texts.add(out.text);
  }
  assert.equal(texts.size, Object.keys(mapped).length);
  const unknown = paymentToolProblemOf({ type: typeOf('something-else'), detail, status: 500 }, 500);
  assert.equal(unknown.kind, 'unknown');
  assert.equal(unknown.text.includes(detail), false);
  assert.equal(typeof unknown.reload, 'boolean');
});

test('R-T55 ① paymentOpsActionsOf는 다른 commander에게만 상태별 승인·반려를 열고 철회는 늘 거짓이다', () => {
  const view = (status) => ({ approvalId: APPROVAL, kind: 'PAYMENT_REFUND_RESEND', status, requestedBy: { adminAccountId: 'req-1', displayName: null, role: 'operator' } });
  const commander = { accountId: 'cmd-1', role: 'commander' };
  const requester = { accountId: 'req-1', role: 'commander' };
  const operator = { accountId: 'op-1', role: 'operator' };
  const csLead = { accountId: 'lead-1', role: 'cs_lead' };
  for (const status of ['PENDING_APPROVAL', 'FAILED', 'EXECUTING', 'DONE', 'REJECTED']) {
    assert.deepEqual(paymentOpsActionsOf(view(status), requester), { approve: false, reject: false, withdraw: false }, `requester ${status}`);
    assert.deepEqual(paymentOpsActionsOf(view(status), operator), { approve: false, reject: false, withdraw: false }, `operator ${status}`);
    assert.deepEqual(paymentOpsActionsOf(view(status), csLead), { approve: false, reject: false, withdraw: false }, `cs_lead ${status}`);
  }
  assert.deepEqual(paymentOpsActionsOf(view('PENDING_APPROVAL'), commander), { approve: true, reject: true, withdraw: false });
  assert.deepEqual(paymentOpsActionsOf(view('FAILED'), commander), { approve: true, reject: false, withdraw: false });
  assert.deepEqual(paymentOpsActionsOf(view('EXECUTING'), commander), { approve: true, reject: false, withdraw: false });
  assert.deepEqual(paymentOpsActionsOf(view('DONE'), commander), { approve: false, reject: false, withdraw: false });
  assert.deepEqual(paymentOpsActionsOf(view('REJECTED'), commander), { approve: false, reject: false, withdraw: false });
});

const BASE_APPROVAL = {
  approvalId: APPROVAL,
  kind: 'PAYMENT_REFUND_RESEND',
  targetRef: CANCEL,
  amount: 8_000,
  reasonCode: 'REFUND_RESEND',
  reasonText: '결제사에 안 나간 환불 재전송',
  evidenceChecked: null,
  requiredApprovals: 2,
  approvals: [],
  status: 'PENDING_APPROVAL',
  requestedBy: { adminAccountId: 'req-1', displayName: null, role: 'operator' },
  requestedAt: '2026-12-18T01:00:00.000Z',
  canApprove: true,
  dueAt: null,
  closeReason: null,
  payeeDigest: null,
  version: 2,
};

const PAYMENT_OPS = {
  action: 'REFUND_RESEND',
  domain: 'TICKET',
  targetId: TARGET,
  orderId: ORDER,
  cancellationId: CANCEL,
  attempt: 1,
  amount: 8_000,
  pg: 'TOSS',
  precheck: { payment: { eligible: true, paymentId: 'p-1' }, domain: { eligible: true, code: null }, raw: { secret: 'x' }, card: { number: '4330' }, phone: '010' },
  result: { outcome: 'REARMED', kind: 'REFUND_RESEND', raw: { secret: 'x' }, accountNumber: '110', email: 'a@b.c' },
  resultCode: null,
  executedAt: '2026-12-18T01:05:00.000Z',
  raw: { card: { number: '4330' } },
  card: '4330',
  accountNumber: '110',
  phone: '010',
  email: 'a@b.c',
};

const hasUnsafeKeyDeep = (value, keys) => {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((v) => hasUnsafeKeyDeep(v, keys));
  return Object.entries(value).some(([k, v]) => keys.includes(k) || hasUnsafeKeyDeep(v, keys));
};

test('R-T55 ② approvalViewOf는 새 두 종류와 paymentOps를 읽고 원문·카드·계좌·전화·메일 키를 버린다', () => {
  for (const kind of ['PAYMENT_REFUND_RESEND', 'PAYMENT_LEDGER_CORRECTION']) {
    const view = approvalViewOf({ ...BASE_APPROVAL, kind, paymentOps: PAYMENT_OPS });
    assert.ok(view, kind);
    assert.equal(view.kind, kind);
    assert.ok(kindLabel(kind).includes(kind === 'PAYMENT_REFUND_RESEND' ? '환불' : '원장'), kindLabel(kind));
    assert.deepEqual(
      { ...view.paymentOps, precheck: undefined, result: undefined },
      {
        action: PAYMENT_OPS.action,
        domain: PAYMENT_OPS.domain,
        targetId: PAYMENT_OPS.targetId,
        orderId: PAYMENT_OPS.orderId,
        cancellationId: PAYMENT_OPS.cancellationId,
        attempt: PAYMENT_OPS.attempt,
        amount: PAYMENT_OPS.amount,
        pg: PAYMENT_OPS.pg,
        precheck: undefined,
        result: undefined,
        resultCode: PAYMENT_OPS.resultCode,
        executedAt: PAYMENT_OPS.executedAt,
      },
    );
    assert.equal(view.paymentOps.precheck.payment.eligible, true);
    assert.equal(view.paymentOps.result.outcome, 'REARMED');
    for (const unsafe of ['raw', 'card', 'accountNumber', 'phone', 'email']) {
      assert.equal(unsafe in view.paymentOps, false, `${kind} paymentOps.${unsafe}`);
      assert.equal(hasUnsafeKeyDeep(view.paymentOps.precheck, [unsafe]), false, `${kind} precheck.${unsafe}`);
      assert.equal(hasUnsafeKeyDeep(view.paymentOps.result, [unsafe]), false, `${kind} result.${unsafe}`);
    }
  }
});

test('R-T55 ② 다른 종류의 paymentOps는 null이고 기존 종류·상태·canAct·version·approvalPageOf 동작은 그대로다', () => {
  const settlement = approvalViewOf({ ...BASE_APPROVAL, kind: 'SETTLEMENT_ADJUSTMENT', paymentOps: PAYMENT_OPS });
  assert.ok(settlement);
  assert.equal(settlement.paymentOps, null);
  assert.equal(settlement.kind, 'SETTLEMENT_ADJUSTMENT');
  assert.equal(kindLabel('SETTLEMENT_ADJUSTMENT'), '정산서 수기 조정');
  assert.equal(kindLabel('PAYOUT_BATCH'), '지급 묶음');
  assert.equal(settlement.version, 2);

  const noVersion = approvalViewOf({ ...BASE_APPROVAL, version: undefined });
  assert.equal(noVersion.version, 1);
  const existing = approvalViewOf({ ...BASE_APPROVAL, kind: 'SYSTEM_FAULT_REFUND' });
  assert.equal(existing.kind, 'SYSTEM_FAULT_REFUND');

  const page = approvalPageOf({ items: [{ ...BASE_APPROVAL, paymentOps: PAYMENT_OPS }, { ...BASE_APPROVAL, kind: 'UNKNOWN' }, 'bad', { ...BASE_APPROVAL, approvalId: '0195f3a0-0000-7000-8000-00000000e002', kind: 'PAYMENT_LEDGER_CORRECTION', paymentOps: PAYMENT_OPS }], nextCursor: 'c1', secret: true });
  assert.equal(page.items.length, 2);
  assert.equal(page.items[1].kind, 'PAYMENT_LEDGER_CORRECTION');
  assert.equal(page.nextCursor, 'c1');
  assert.equal('secret' in page, false);

  const view = approvalViewOf({ ...BASE_APPROVAL, paymentOps: PAYMENT_OPS });
  const actor = { accountId: 'cmd-1', role: 'commander' };
  assert.deepEqual(canAct(view, actor), { approve: true, reject: true, withdraw: false });
  // 기존 canAct는 EXECUTING을 열지 않는다. 결제 도구 카드 모델이 따로 계산한다
  const executing = approvalViewOf({ ...BASE_APPROVAL, status: 'EXECUTING', paymentOps: PAYMENT_OPS });
  assert.deepEqual(canAct(executing, actor), { approve: false, reject: false, withdraw: false });
  assert.deepEqual(paymentOpsActionsOf(executing, actor), { approve: true, reject: false, withdraw: false });
});
