// SCR-015 목록 담기 ②: 목록 카드가 상세 응답의 fulfillments·pickupSlots로 수령 방식 후보를 만든다.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const { pickupOptionsForCart } = await import('./pickup.ts');

const slot = (over = {}) => ({ pickupSlotId: 'slot-1', startsAt: '2026-10-25T06:00:00Z', endsAt: '2026-10-25T07:30:00Z', ...over });

test('SCR-015 목록 담기 ② 수령 시간대가 있으면 현장 수령 한 줄 대신 시간대를 고른다', () => {
  const options = pickupOptionsForCart({ delivery: 'ship-or-site', pickupSlots: [slot(), slot({ pickupSlotId: 'slot-2', ticketHoldersOnly: true })] }, true);
  assert.deepEqual(
    options.map((o) => o.value),
    ['ship', 'slot:slot-1', 'slot:slot-2'],
  );
  assert.equal(options[0].label, '택배 배송');
  assert.equal(options[1].description, '현장 수령 시간대');
  assert.equal(options[2].description, '티켓 소지자 전용 수령 시간대');
});

test('SCR-015 목록 담기 ② 티켓이 없으면 티켓 소지자 전용 시간대를 빼고, 시간대가 없으면 현장 수령 한 줄을 둔다', () => {
  assert.deepEqual(
    pickupOptionsForCart({ delivery: 'site-only', pickupSlots: [slot(), slot({ pickupSlotId: 'slot-2', ticketHoldersOnly: true })] }, false).map((o) => o.value),
    ['slot:slot-1'],
  );
  assert.deepEqual(
    pickupOptionsForCart({ delivery: 'ship-or-site', pickupSlots: [] }, true).map((o) => o.value),
    ['ship', 'site'],
  );
  // 부가 상품(월렛 이용권)은 수령 방식이 없다
  assert.deepEqual(pickupOptionsForCart({ delivery: 'pass' }, true), []);
});
