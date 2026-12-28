// SCR-045 건의 글과 처리 규칙의 값(d5 §7.6). 눌러 보는 것은 ui/case-actions.test.mjs다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { caseLinkOf, categoryText, resultNoteText, targetText } from './case-text.ts';
import { tempBlockDays, tempBlockEndsAt, reviewModerationPlan } from './live.ts';
import { memoNoteOf, memoOf } from './settlement-ops.ts';
import { adjustmentDraftOf, statementDisputeOf } from './statement-dispute.ts';

const ID = '0194f062-0000-7000-8000-0000000abcde';

test('SCR-045 ⑲ 대상은 무엇의 번호인지와 끝자리만 보이고, 전송 실패와 잔액 차이는 뜻으로 보인다', () => {
  assert.equal(targetText({ kind: 'REFUND_FAILED', category: 'REFUND', targetRef: ID }), '취소 …0abcde');
  assert.equal(targetText({ kind: 'REFUND_FAILED', category: 'COMPENSATION', targetRef: ID }), '주문 …0abcde');
  assert.equal(targetText({ kind: 'KOPIS_REPORT_FAILED', category: 'REPORT_OVERDUE', targetRef: `2026-12-26:${ID}` }), '2026-12-26 전송 · 회차 …0abcde');
  assert.equal(targetText({ kind: 'PG_BALANCE_MISMATCH', category: 'SETTLEMENT', targetRef: 'TOSS:ESCROW' }), '토스페이먼츠 에스크로 상점');
});

test('SCR-045 ⑳ 모르는 세부 코드는 코드 그대로 보이지 않고, 같은 코드라도 종류마다 뜻이 맞다', () => {
  assert.equal(categoryText({ kind: 'FLAGGED', category: 'SOMETHING_NEW' }), '기타');
  assert.equal(categoryText({ kind: 'FLAGGED', category: '' }), '—');
  assert.notEqual(categoryText({ kind: 'REFUND_FAILED', category: 'COMPENSATION' }), categoryText({ kind: 'COMPENSATION_PENDING', category: 'COMPENSATION' }));
  assert.equal(resultNoteText('system-refund:장애로 미발급'), '시스템 잘못 환불 요청: 장애로 미발급');
  assert.equal(resultNoteText('사람이 적은 메모'), '사람이 적은 메모');
});

test('SCR-045 ㉑ 처리 화면 링크는 그 역할이 열 수 있는 화면만 잇는다', () => {
  assert.equal(caseLinkOf({ kind: 'JUDGEMENT_PENDING', targetRef: ID }, 'cs_lead').to, `/cancellations/${ID}`);
  assert.equal(caseLinkOf({ kind: 'APPROVAL_EXECUTION_FAILED', targetRef: ID }, 'commander').to, `/cs/approvals/${ID}`);
  assert.equal(caseLinkOf({ kind: 'PORTONE_PAYOUT_EXECUTION', targetRef: ID }, 'operator').to, '/settlements');
  assert.equal(caseLinkOf({ kind: 'PORTONE_PAYOUT_EXECUTION', targetRef: ID }, 'cs_lead'), null);
  assert.equal(caseLinkOf({ kind: 'DISPUTE', targetRef: ID }, 'cs_lead'), null);
});

test('SCR-045 ㉒ 임시조치는 오늘부터 30일까지 고를 수 있고, 마지막 날을 골라도 서버의 30일을 넘지 않는다', () => {
  const now = Date.parse('2026-12-28T16:00:00.000Z'); // 12월 29일 01:00 KST
  assert.deepEqual(tempBlockDays(now), { min: '2026-12-29', max: '2027-01-28' });
  for (const day of ['2026-12-29', '2027-01-28']) {
    const plan = reviewModerationPlan({ action: 'TEMP_BLOCK', reason: '까닭', violation: 'RIGHTS', endsAt: tempBlockEndsAt(day, now) }, now);
    assert.equal(plan.ok, true, day);
  }
  assert.equal(tempBlockEndsAt('2026-12-30', now), '2026-12-30T14:59:59.000Z');
  assert.equal(tempBlockEndsAt('', now), undefined);
});

test('SCR-045 ㉓ 남긴 처리 기록을 되읽어 고치면 설명이 두 번 붙지 않는다', () => {
  const saved = memoNoteOf('PG_BALANCE_MISMATCH', { explanation: '원 미만 끝수', text: '12원 차이' });
  assert.deepEqual(saved, { ok: true, note: '원 미만 끝수: 12원 차이' });
  assert.deepEqual(memoOf('PG_BALANCE_MISMATCH', saved.note), { explanation: '원 미만 끝수', text: '12원 차이' });
  assert.equal(memoNoteOf('PAYOUT_ERROR', { explanation: null, text: '가'.repeat(2_001) }).ok, false);
});

test('SCR-045 ㉔ 정산 이의의 금액을 하나라도 읽지 못하면 0원으로 채우지 않고 읽지 못한 것으로 본다', () => {
  const dispute = { statementId: 's', disputeId: 'd', status: 'DISPUTED', disputeReasonCode: 'OTHER', grossAmount: 1, refundAmount: 0, commissionAmount: 0, commissionVat: 0, offsetAmount: 0, payoutAmount: -500 };
  assert.deepEqual([statementDisputeOf({ statementDispute: dispute }).payout, statementDisputeOf({ statementDispute: dispute }).isOpen], ['−₩500', true]);
  assert.equal(statementDisputeOf({ statementDispute: { ...dispute, refundAmount: undefined } }), null);
  assert.equal(statementDisputeOf({}), null);
});

test('SCR-045 ㉕ 그 밖의 이의를 인정하려면 근거 메모가 필요하고, 금액은 빼기 기호와 쉼표를 받는다', () => {
  assert.equal(adjustmentDraftOf({ amount: '1000', evidenceNote: ' ' }, 'OTHER').field, 'evidenceNote');
  assert.deepEqual(adjustmentDraftOf({ amount: '−1,000', evidenceNote: '' }, 'OFFSET'), { ok: true, amount: -1_000, evidenceNote: '' });
  for (const amount of ['', '0', '1.5', '천 원']) assert.equal(adjustmentDraftOf({ amount, evidenceNote: '' }, 'OFFSET').field, 'amount', amount);
});
