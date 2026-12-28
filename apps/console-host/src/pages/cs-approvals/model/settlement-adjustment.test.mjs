// F-06-3 S3 SCR-046 정산서 수기 조정 요청 양식의 값 해석(F-06-3 GAT-290, settlement §4.3·§9, d5 §7.7,
// docs/review/plans/F-06-3-s3.md §5.1·§6 '콘솔 양식 모델').
// 새 모듈 model/settlement-adjustment.ts가 없으면 import 단계에서 실패한다. 서버·브라우저 저장소는 쓰지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ADJUSTMENT_REASON_OPTIONS,
  adjustmentDraftKey,
  adjustmentDraftOf,
  adjustmentOutcomeOf,
  adjustmentProblemOf,
  briefAllowsAdjustment,
  briefProblemOf,
  statementIdOf,
  submissionKeyOf,
} from './settlement-adjustment.ts';
import { statementStatusLabel } from './live.ts';

const BASE_INPUT = { statementId: 'statement-1', amount: '10000', reasonCode: 'LEDGER_ERROR', evidenceNote: '원장 오류 정정' };
const draftOf = (over = {}) => adjustmentDraftOf({ ...BASE_INPUT, ...over });
const briefOf = (status) => ({ statementId: 'statement-1', status, grossAmount: 30_000_000, refundAmount: 2_000_000, commissionAmount: 2_800_000, commissionVat: 280_000, offsetAmount: 0, payoutAmount: 24_920_000 });
const typeOf = (type) => `https://peaket.example/problems/${type}`;

test('F-06-3 S3 ① 금액 -300000·+1000·1,000,000을 받고 trim한 전송 본문을 주며 disputeId가 없다', () => {
  for (const [text, expected] of [
    ['-300000', -300_000],
    ['+1000', 1_000],
    ['1,000,000', 1_000_000],
  ]) {
    const out = draftOf({ amount: text });
    assert.equal(out.ok, true, text);
    assert.deepEqual(out, { ok: true, statementId: 'statement-1', amount: expected, reasonCode: 'LEDGER_ERROR', evidenceNote: '원장 오류 정정' });
    assert.equal('disputeId' in out, false);
  }
});

test('F-06-3 S3 ② 0·1.5·abc·안전 정수 밖 금액은 amount 칸 오류로 거른다', () => {
  for (const amount of ['0', '-0', '1.5', 'abc', String(Number.MAX_SAFE_INTEGER + 1), '-9007199254740992', '']) {
    const out = draftOf({ amount });
    assert.deepEqual({ amount, ok: out.ok }, { amount, ok: false });
    assert.equal(out.field, 'amount', amount);
    assert.ok(out.text.length > 0);
  }
});

test('F-06-3 S3 ③ 정산서 ID 1자·64자를 받고 0자·65자를 거른다', () => {
  assert.deepEqual(statementIdOf(' a '), { ok: true, value: 'a' });
  assert.equal(statementIdOf('가'.repeat(64)).ok, true);
  for (const raw of ['', '   ', '가'.repeat(65)]) {
    const out = statementIdOf(raw);
    assert.deepEqual({ len: raw.length, ok: out.ok }, { len: raw.length, ok: false });
    assert.match(out.text, /정산서 ID/);
  }
});

test('F-06-3 S3 ④ 근거 메모 1자·2,000자를 받고 0자·2,001자를 거른다', () => {
  const one = draftOf({ evidenceNote: ' 가 ' });
  assert.equal(one.ok, true);
  assert.equal(one.evidenceNote, '가');
  assert.equal(draftOf({ evidenceNote: '가'.repeat(2_000) }).ok, true);
  for (const evidenceNote of ['', '   ', '가'.repeat(2_001)]) {
    const out = draftOf({ evidenceNote });
    assert.deepEqual({ len: evidenceNote.length, ok: out.ok }, { len: evidenceNote.length, ok: false });
    assert.equal(out.field, 'evidenceNote');
  }
});

test('F-06-3 S3 ⑤ 사유 코드 셋만 받고 이의 코드 다섯·빈 값은 거른다', () => {
  assert.deepEqual(ADJUSTMENT_REASON_OPTIONS.map((o) => o.code), ['LEDGER_ERROR', 'CONTRACT_CORRECTION', 'AGREED_DEDUCTION']);
  assert.deepEqual(ADJUSTMENT_REASON_OPTIONS.map((o) => o.label), ['원장 오류 정정', '계약 수수료율 정정', '합의한 차감']);
  for (const reasonCode of ['LEDGER_ERROR', 'CONTRACT_CORRECTION', 'AGREED_DEDUCTION']) {
    const out = draftOf({ reasonCode });
    assert.deepEqual({ reasonCode, ok: out.ok }, { reasonCode, ok: true });
    assert.equal(out.reasonCode, reasonCode);
  }
  for (const reasonCode of ['GROSS_AMOUNT', 'REFUND_AMOUNT', 'COMMISSION', 'OFFSET', 'OTHER', '', 'ledger_error']) {
    const out = draftOf({ reasonCode });
    assert.deepEqual({ reasonCode, ok: out.ok }, { reasonCode, ok: false });
    assert.equal(out.field, 'reasonCode');
  }
});

test('F-06-3 S3 ⑥ briefAllowsAdjustment가 두 허용 상태와 여덟 거부 상태를 가르고 d5 문구·CS 처리함 안내를 준다', () => {
  for (const status of ['NOTIFIED', 'CONFIRMED']) {
    const out = briefAllowsAdjustment(briefOf(status));
    assert.deepEqual({ status, out }, { status, out: { allowed: true, text: null } });
  }
  for (const status of ['SCHEDULED', 'PAID', 'FAILED']) {
    const out = briefAllowsAdjustment(briefOf(status));
    assert.deepEqual({ status, allowed: out.allowed }, { status, allowed: false });
    assert.equal(out.text, '지급을 요청한 정산서는 조정할 수 없습니다');
  }
  const disputed = briefAllowsAdjustment(briefOf('DISPUTED'));
  assert.equal(disputed.allowed, false);
  assert.match(disputed.text, /CS 처리함/);
  assert.match(disputed.text, /정산 이의/);
  for (const status of ['HELD', 'CARRIED_OVER', 'SUPERSEDED', 'CALCULATED']) {
    const out = briefAllowsAdjustment(briefOf(status));
    assert.deepEqual({ status, allowed: out.allowed }, { status, allowed: false });
    assert.ok(out.text.includes(statementStatusLabel(status)), `${status}: ${out.text}`);
  }
});

test('F-06-3 S3 ⑦ submissionKeyOf는 같은 초안에 같은 키를, 바뀐 초안에 새 키를 주고 draftKey는 정해진 순서로 같다', () => {
  let calls = 0;
  const make = () => `key-${++calls}`;
  const first = submissionKeyOf(null, 'draft-a', make);
  const same = submissionKeyOf({ draftKey: 'draft-a', key: first }, 'draft-a', make);
  const changed = submissionKeyOf({ draftKey: 'draft-a', key: first }, 'draft-b', make);
  assert.equal(first, 'key-1');
  assert.equal(same, first);
  assert.equal(changed, 'key-2');
  assert.equal(calls, 2);
  // 새로고침·다시 시도가 아니라 초안이 그대로면 앞 키를 쓴다
  assert.equal(submissionKeyOf({ draftKey: 'draft-a', key: first }, 'draft-a', make), first);

  const draft = { statementId: 'statement-1', amount: -300_000, reasonCode: 'AGREED_DEDUCTION', evidenceNote: '합의서' };
  assert.equal(adjustmentDraftKey(draft), adjustmentDraftKey({ ...draft }));
  assert.notEqual(adjustmentDraftKey(draft), adjustmentDraftKey({ ...draft, amount: -300_001 }));
  assert.match(adjustmentDraftKey(draft), /statement-1/);
});

test('[ASVS v5.0.0-8.3.1] F-06-3 S3 ⑧ briefProblemOf·adjustmentProblemOf가 404·403·503·409·422를 가르고 서버 detail 원문을 옮기지 않는다', () => {
  const detail = '서버 원문: 정산서 0194c000 계좌 1234';
  for (const [status, type, kind] of [
    [404, 'not-found', 'not-found'],
    [403, 'approval-role-required', 'role'],
    [503, 'settlement-dependency-unavailable', 'unavailable'],
    [500, 'internal-error', 'unknown'],
  ]) {
    const out = briefProblemOf({ type: typeOf(type), detail, status }, status);
    assert.deepEqual({ status, kind: out.kind }, { status, kind });
    assert.ok(out.text.length > 0);
    assert.equal(out.text.includes(detail), false);
    assert.equal(out.text.includes('0194c000'), false);
  }

  for (const [status, type] of [
    [409, 'settlement-adjustment-not-allowed'],
    [409, 'settlement-adjustment-pending'],
    [409, 'settlement-adjustment-applied'],
    [409, 'settlement-adjustment-void'],
    [409, 'idempotency-key-reused'],
    [409, 'settlement-adjustment-dispute-in-progress'],
    [409, 'settlement-adjustment-dispute-not-open'],
  ]) {
    const out = adjustmentProblemOf({ type: typeOf(type), detail, status }, status);
    assert.deepEqual({ type, kind: out.kind }, { type, kind: type });
    assert.deepEqual({ type, reload: out.reloadBrief }, { type, reload: true });
    assert.equal(out.text.includes(detail), false);
  }

  // 이의가 먼저 들어온 정산서는 CS 처리함으로 안내하고, 근거 메모가 빠진 요청은 적으라고 안내한다(ADR-0629)
  assert.match(adjustmentProblemOf({ type: typeOf('settlement-adjustment-dispute-in-progress'), status: 409 }, 409).text, /CS 처리함/);
  assert.match(adjustmentProblemOf({ type: typeOf('settlement-adjustment-note-required'), status: 422 }, 422).text, /근거 메모/);

  // 이의와 사유가 맞지 않는 422도 브리프를 다시 읽지만, 계획이 강제한 재시도 규칙은 아니다
  const mismatch = adjustmentProblemOf({ type: typeOf('settlement-adjustment-dispute-mismatch'), detail, status: 422 }, 422);
  assert.equal(mismatch.kind, 'settlement-adjustment-dispute-mismatch');
  assert.equal(mismatch.retrySameKey, false);
  assert.equal(mismatch.text.includes(detail), false);

  const unavailable = adjustmentProblemOf({ type: typeOf('settlement-dependency-unavailable'), detail, status: 503 }, 503);
  assert.equal(unavailable.retrySameKey, true);
  assert.equal(unavailable.reloadBrief, false);
  const role = adjustmentProblemOf({ type: typeOf('approval-role-required'), detail, status: 403 }, 403);
  assert.equal(role.kind, 'approval-role-required');
  assert.equal(role.retrySameKey, false);
  assert.equal(role.reloadBrief, false);
  assert.equal(role.text.includes(detail), false);
});

test('F-06-3 S3 ⑨ adjustmentOutcomeOf는 SETTLEMENT_ADJUSTMENT 202만 성공으로 읽고 잘못된 202를 거른다', () => {
  assert.deepEqual(adjustmentOutcomeOf({ approvalId: 'approval-1', kind: 'SETTLEMENT_ADJUSTMENT', status: 'PENDING_APPROVAL' }), { ok: true, approvalId: 'approval-1' });
  for (const raw of [{}, { approvalId: '', kind: 'SETTLEMENT_ADJUSTMENT' }, { approvalId: 'approval-1', kind: 'PAYOUT_BATCH' }, { approvalId: 'approval-1' }, null]) {
    const out = adjustmentOutcomeOf(raw);
    assert.equal(out.ok, false);
    assert.ok(out.text.length > 0);
  }
});
