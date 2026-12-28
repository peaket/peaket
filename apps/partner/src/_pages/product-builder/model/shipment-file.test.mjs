import assert from 'node:assert/strict';
import { test } from 'node:test';
import { problemsOf } from './shipment-file.ts';

test('SCR-023 송장 등록 실패 사유는 늘 수 있어서, 화면이 모르는 사유가 와도 줄과 주문을 알리고 원문은 보이지 않는다', () => {
  const upload = { text: '', count: 2, problems: [], blankCount: 0, sharedTrackingNos: [], linesOf: (row) => [row] };
  const failedRows = [
    { row: 3, orderNumber: 'P-3', reason: 'NEW_REASON' },
    { row: 2, orderNumber: 'P-2', reason: 'NOT_FOUND' },
  ];
  assert.deepEqual(problemsOf(upload, { totalRows: 2, appliedCount: 0, failedRows }), [
    { lines: [2], name: 'P-2', text: '없는 주문입니다. 우리 상품의 주문인지, 번호가 맞는지 확인해 주세요' },
    { lines: [3], name: 'P-3', text: '등록할 수 없는 줄입니다' },
  ]);
});
