// 현장 수령 시간대 칸과 옵션 칸의 검사(SCR-023, ADR-0646).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyPickupSlot, pickupSlotErrors, pickupSlotValueOf, toPickupSlotInput, withPickupEvent } from './pickup-slots.ts';
import { EMPTY_PRODUCT_FORM, buildProductBody, detailToForm } from './product-live.ts';
import { optionsText, parseOptions } from './product-options.ts';

const NOW = Date.parse('2026-12-01T00:00:00+09:00');
const EVENT = { startsAt: '2026-12-24T10:00:00.000Z', endsAt: '2026-12-24T12:00:00.000Z' };
const slot = (over = {}) => ({ ...withPickupEvent({ ...emptyPickupSlot('k1'), productionId: 'p1' }, 'e1', EVENT), ...over });
const saved = (over = {}) => ({ pickupSlotId: 's1', eventId: 'e1', productionId: 'p1', productionTitle: '공연', startsAt: '2026-12-24T08:00:00.000Z', endsAt: '2026-12-24T10:00:00.000Z', ticketHoldersOnly: false, hasOrders: true, ...over });
const goods = (over = {}) => ({ ...EMPTY_PRODUCT_FORM, name: '응원봉', price: '1,000', fulfillments: ['PICKUP'], returnAddress: '서울', ...over });

test('ADR-0646 회차를 고르면 공연 두 시간 전부터 시작까지를 넣고, 공연 당일 0시보다 앞당기지 않는다', () => {
  assert.deepEqual([slot().startsAt, slot().endsAt], ['2026-12-24T17:00', '2026-12-24T19:00']);
  const early = withPickupEvent(emptyPickupSlot('k'), 'e1', { startsAt: '2026-12-23T16:00:00.000Z', endsAt: '2026-12-23T18:00:00.000Z' });
  assert.deepEqual([early.startsAt, early.endsAt], ['2026-12-24T00:00', '2026-12-24T01:00']);
});

test('ADR-0646 빈 칸, 거꾸로 된 시각, 지난 시각, 공연 당일 밖, 겹친 줄을 그 줄의 오류로 보인다', () => {
  const errorOf = (s, now = NOW) => pickupSlotErrors([s], [], now).k1;
  assert.equal(errorOf(slot()), undefined);
  assert.match(errorOf(emptyPickupSlot('k1')), /공연을 골라/);
  assert.match(errorOf({ ...emptyPickupSlot('k1'), productionId: 'p1' }), /회차를 골라/);
  assert.match(errorOf(slot({ endsAt: '' })), /모두 적어/);
  assert.match(errorOf(slot({ endsAt: '2026-12-24T17:00' })), /늦어야/);
  assert.match(errorOf(slot(), Date.parse('2026-12-25T00:00:00+09:00')), /지난/);
  assert.match(errorOf(slot({ startsAt: '2026-12-23T23:00' })), /공연 당일/);
  assert.match(errorOf(slot({ endsAt: '2026-12-25T00:01' })), /공연 당일/);
  assert.equal(errorOf(slot({ endsAt: '2026-12-25T00:00' })), undefined);
  assert.deepEqual(Object.keys(pickupSlotErrors([slot(), slot({ key: 'k2' })], [], NOW)), ['k2']);
});

test('ADR-0646 저장된 그대로인 줄은 지난 것이어도 막지 않고, 고치면 다시 본다', () => {
  const later = Date.parse('2027-01-01T00:00:00+09:00');
  const value = pickupSlotValueOf(saved());
  assert.deepEqual(pickupSlotErrors([value], [saved()], later), {});
  assert.match(pickupSlotErrors([{ ...value, endsAt: '2026-12-24T20:00' }], [saved()], later).s1, /지난/);
});

test('ADR-0646 보낼 때 저장된 줄은 ID를 싣고 새 줄은 싣지 않는다. 시각은 KST로 읽는다', () => {
  assert.deepEqual(toPickupSlotInput(pickupSlotValueOf(saved())), { pickupSlotId: 's1', eventId: 'e1', startsAt: '2026-12-24T08:00:00.000Z', endsAt: '2026-12-24T10:00:00.000Z', ticketHoldersOnly: false });
  assert.equal('pickupSlotId' in toPickupSlotInput(slot()), false);
});

test('ADR-0646 현장 수령을 켜고 시간대 없이 게시하면 막고, 초안은 된다. 현장 수령을 끄면 시간대를 보내지 않는다', () => {
  assert.match(buildProductBody(goods(), null, NOW).errors.pickupSlots, /하나 이상/);
  assert.deepEqual(buildProductBody(goods({ status: 'DRAFT' }), null, NOW).body.pickupSlots, []);
  assert.equal(buildProductBody(goods({ pickupSlots: [slot()] }), null, NOW).body.pickupSlots.length, 1);
  const off = buildProductBody(goods({ fulfillments: ['DELIVERY'], returnAddress: '서울', pickupSlots: [slot({ endsAt: '' })] }), null, NOW);
  assert.equal('pickupSlots' in off.body, false);
});

test('ADR-0301 부가 상품은 월렛 이용권으로만 저장한다. 잘못 저장된 상품을 열어도 바로잡는다', () => {
  const addon = goods({ type: 'PARKING', ticketLinked: true, linkedProductionId: 'p1', linkedEventId: 'e1' });
  assert.deepEqual(buildProductBody(addon, null, NOW).body.fulfillments, ['WALLET']);
  assert.deepEqual(detailToForm({ ticketLinked: true, price: 1000, shippingFee: null, returnShippingFee: null, limitedQty: null, fulfillments: ['PICKUP'], pickupSlots: [], attributes: {} }).fulfillments, ['WALLET']);
});

test('FR-024 옵션은 한 줄에 하나씩 이름과 값으로 바꾸고, 저장된 것을 다시 같은 글로 보인다', () => {
  const text = '색상: 인디고, 화이트\n사이즈: M, L';
  const options = [{ name: '색상', values: ['인디고', '화이트'] }, { name: '사이즈', values: ['M', 'L'] }];
  assert.deepEqual(parseOptions(text), { options });
  assert.equal(optionsText(options), text);
  assert.equal(optionsText('옛 글'), '');
  assert.deepEqual(parseOptions(' \n'), { options: [] });
  for (const [bad, words] of [['인디고, 화이트', /모양으로/], ['색상:', /모양으로/], ['색상: 빨강, 빨강', /두 번/], ['색상: 빨강\n색상: 파랑', /두 번/], [`${'가'.repeat(31)}: 나`, /30자/]]) assert.match(parseOptions(bad).error, words);
});
