// SCR-045 굿즈 반품 건(P-T87 ⑥~⑧, ADR-0628). 서버 값 → 화면 값과 판단·오류의 글.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { decisionErrorOf, decisionReasonIssue, inquiryKindOf, merchReturnOf, needsDecision } = await import('../model/merch-return.ts');
const RETURN = { orderNumber: 'M261228000001', productName: '응원봉', quantity: 2, goodsAmount: 20000, returnFee: 3000, itemStatus: 'DISPUTED', reason: 'CHANGE_OF_MIND', ticketLinked: false, requestedAt: '2026-12-20T00:00:00Z', rejection: { reasonCode: 'DAMAGED_BY_BUYER', evidence: '모서리가 찢어짐' }, decisions: ['ACCEPT', 'DENY', 'BURN'] };
const DISPUTE = { kind: 'DISPUTE', category: 'MERCH_RETURN' };

test('P-T87 ⑥ 반품의 내용과 판매자의 근거를 보이고, 모르는 판단은 버튼으로 그리지 않는다', () => {
  const v = merchReturnOf({ merchReturn: RETURN }, DISPUTE);
  assert.deepEqual(v.facts.map((f) => f.value), ['M261228000001', '응원봉 2개', '20,000원', '3,000원', '단순 변심', '12. 20. 09:00']);
  assert.equal(v.rejection.evidence, '모서리가 찢어짐');
  assert.deepEqual(v.decisions, ['ACCEPT', 'DENY']);
  assert.match(merchReturnOf({ merchReturn: { ...RETURN, decisions: [] } }, DISPUTE).guide, /이미 처리/);
  assert.equal(merchReturnOf({ merchReturn: { ...RETURN, decisions: [] } }, { ...DISPUTE, status: 'RESOLVED' }).guide, '');
  assert.match(merchReturnOf({ merchReturn: { ...RETURN, ticketLinked: true } }, { ...DISPUTE, kind: 'RETURN_DELAYED' }).guide, /부가 상품/);
});

test('P-T87 ⑦ 읽지 못한 반품은 판단할 수 없고, 문의에서 온 분쟁은 반품으로 보지 않는다', () => {
  for (const raw of [{ merchReturn: null }, {}, null]) assert.deepEqual([merchReturnOf(raw, DISPUTE).facts, merchReturnOf(raw, DISPUTE).decisions], [null, []]);
  assert.deepEqual([null, RETURN, { ...RETURN, decisions: [] }].map((r) => needsDecision(merchReturnOf({ merchReturn: r }, DISPUTE))), [true, true, false]);
  assert.equal(merchReturnOf({ merchReturn: RETURN }, { kind: 'DISPUTE', category: 'SELLER_DISPUTE' }), null);
  assert.deepEqual([inquiryKindOf(DISPUTE), inquiryKindOf({ kind: 'DISPUTE', category: 'SELLER_DISPUTE' })], ['', 'DISPUTE']);
});

test('P-T87 ⑧ 까닭이 비거나 길면 보내지 않고, 답을 잃으면 실패라고 단정하지 않는다', () => {
  assert.match(decisionReasonIssue('  '), /적어/);
  assert.match(decisionReasonIssue('가'.repeat(1001)), /1,000자/);
  assert.equal(decisionReasonIssue('가'.repeat(1000)), null);
  assert.deepEqual([409, 412].map((status) => decisionErrorOf({ status, type: 'x' }).reload), [true, true]);
  assert.match(decisionErrorOf(new TypeError('fetch failed')).text, /확인하지 못했습니다/);
});
