// 승인 업무 사유 코드가 서버와 같은지, 모르는 코드가 화면에 그대로 나오지 않는지 본다
import assert from 'node:assert/strict';
import test from 'node:test';
import { REQUEST_REASON_CODES } from '../../../../../services/ops-svc/src/modules/approvals/domain/request-reasons.ts';
import { REQUEST_REASONS, requestReasonLabel } from './reason.ts';

test('SCR-046 ⑥ 화면이 고르게 하는 사유 코드는 서버가 받는 코드와 종류·차례까지 같다', () => {
  const shown = Object.fromEntries(Object.entries(REQUEST_REASONS).map(([kind, options]) => [kind, options.map((o) => o.code)]));
  assert.deepEqual(shown, REQUEST_REASON_CODES);
});

test('SCR-046 ⑥ 사유 이름은 종류를 보고 정하고, 모르는 코드는 기타로 적는다', () => {
  assert.equal(requestReasonLabel('SYSTEM_FAULT_REFUND', 'DUPLICATE_PAYMENT'), '중복 결제');
  assert.equal(requestReasonLabel('SYSTEM_FAULT_REFUND', 'CHARGED_ON_CLOSED_ORDER'), '닫힌 주문에 과금');
  assert.equal(requestReasonLabel('DISCRETIONARY_WAIVER', 'DUPLICATE_PAYMENT'), '기타');
  assert.equal(requestReasonLabel('PAYOUT_BATCH', 'PAYOUT_BATCH'), null);
  assert.equal(requestReasonLabel('SYSTEM_FAULT_REFUND', null), null);
});
