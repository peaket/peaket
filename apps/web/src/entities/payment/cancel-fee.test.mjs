// 팬 화면의 취소 공제표(POL-032, ADR-0695). 공연 상세·주문서·취소 화면이 같은 줄을 쓴다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cancelFeeRows } from './cancel-fee.ts';

const band = (gte, lte, rate) => ({ daysLeft: { gte, lte }, rate });
const rowsOf = (bands) => cancelFeeRows(bands).map((r) => [r.when, r.fee]);

test('P-T100 ⑥ 판매자가 정한 공제율이 없으면 기본 공제표 여섯 줄이다', () => {
  assert.deepEqual(rowsOf([]), [
    ['예매 후 24시간 안', '없음'],
    ['관람일 10일 전까지', '없음'],
    ['관람일 9~7일 전', '10%'],
    ['관람일 6~3일 전', '20%'],
    ['관람일 2~1일 전', '30%'],
    ['공연 당일 시작 전까지', '90%'],
  ]);
});

test('P-T100 ⑦ 판매자가 낮춘 구간은 그 공제율로, 나머지 날은 기본 공제율로 나눠 보인다', () => {
  assert.deepEqual(rowsOf([band(5, 9, 0), band(1, 1, 15), band(0, 0, 50)]), [
    ['예매 후 24시간 안', '없음'],
    ['관람일 5일 전까지', '없음'],
    ['관람일 4~3일 전', '20%'],
    ['관람일 2일 전', '30%'],
    ['관람일 1일 전', '15%'],
    ['공연 당일 시작 전까지', '50%'],
  ]);
});
