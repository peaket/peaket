// 판매 현황의 매표소 몫(ADR-0692, docs/features/box-office.md §6.3)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shareText } from './share-text.ts';

test('BX-T20 ⑧ 팔린 좌석을 온라인과 매표소로 나눠 적고, 매표소를 쓰지 않은 회차에는 적지 않는다', () => {
  const sales = { soldCount: 34, soldAmount: 1_700_000, canceledCount: 2 };
  assert.equal(shareText(sales, 1_234), '팔린 좌석 가운데 온라인 1,200석, 매표소 34석(1,700,000원, 취소 2석)입니다.');
  // 합계가 1분 늦어 매표소보다 적을 때
  assert.match(shareText(sales, 30), /온라인 0석/);
  assert.equal(shareText({ ...sales, canceledCount: 0 }, undefined), '매표소 34석(1,700,000원)이 위 숫자에 들어 있습니다.');
  assert.equal(shareText({ soldCount: 0, soldAmount: 0, canceledCount: 0 }, 1_234), null);
});
