// 굿즈 정산 흐름의 순수 부분 시험. 서버에는 보내지 않는다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { expectedPayout } from './lib/goods-settlement.mjs';

test('POL-039 굿즈 지급액: 줄마다 수수료를 버림하고, 부가세를 빼고, 반품 배송비를 더한다', () => {
  // 33,000원의 10%는 3,300원, 부가세 330원
  assert.equal(expectedPayout({ sales: [{ amount: 33_000, commissionRateBp: 1_000 }], returnFee: 2_500 }), 33_000 - 3_300 - 330 + 2_500);
  // 줄마다 버림한다: 15원의 10%는 1원씩이고, 합쳐서 버림하면 3원이다
  assert.equal(expectedPayout({ sales: [{ amount: 15, commissionRateBp: 1_000 }, { amount: 15, commissionRateBp: 1_000 }], returnFee: 0 }), 28);
  assert.equal(expectedPayout({ sales: [], returnFee: 2_500 }), 2_500);
});
