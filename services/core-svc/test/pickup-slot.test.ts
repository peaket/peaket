// 현장 수령 시간대의 규칙(ADR-0646, FR-015, FR-024). 파트너가 보낸 목록을 지금 목록과 견주어 무엇을 바꿀지 정한다.
import { describe, expect, test } from 'vitest';
import { applySlotChange, assertPickupReady, planPickupSlots, type PickupEvent, type PickupSlotInput, type ProductPickupSlot } from '../src/modules/shop/domain/pickup-slot.js';

const PROMOTER = '00000000-0000-4000-8000-0000000000aa';
const PRODUCT = '00000000-0000-4000-8000-0000000000bb';
const EVENT = '00000000-0000-4000-8000-000000000001';
const LATE = '00000000-0000-4000-8000-000000000002';
const FOREIGN = '00000000-0000-4000-8000-000000000003';
const CANCELLED = '00000000-0000-4000-8000-000000000004';
const NOW = Date.parse('2026-12-01T00:00:00+09:00');

const event = (startsAt: string, endsAt: string, over: Partial<PickupEvent> = {}): PickupEvent => ({ promoterId: PROMOTER, productionId: 'p', title: '공연', startsAt: new Date(startsAt), endsAt: new Date(endsAt), isCancelled: false, ...over });
const EVENTS = new Map([
  [EVENT, event('2026-12-24T19:00:00+09:00', '2026-12-24T21:00:00+09:00')],
  // 자정을 넘겨 끝난다
  [LATE, event('2026-12-31T22:00:00+09:00', '2027-01-01T01:00:00+09:00')],
  [FOREIGN, event('2026-12-24T19:00:00+09:00', '2026-12-24T21:00:00+09:00', { promoterId: 'other' })],
  [CANCELLED, event('2026-12-24T19:00:00+09:00', '2026-12-24T21:00:00+09:00', { isCancelled: true })],
]);
const input = (over: Partial<PickupSlotInput> = {}): PickupSlotInput => ({ eventId: EVENT, startsAt: '2026-12-24T17:00:00+09:00', endsAt: '2026-12-24T19:00:00+09:00', ...over });
const saved = (slotId: string, over: Partial<ProductPickupSlot> = {}): ProductPickupSlot => ({
  slotId,
  productId: PRODUCT,
  eventId: EVENT,
  startsAt: new Date('2026-12-24T17:00:00+09:00'),
  endsAt: new Date('2026-12-24T19:00:00+09:00'),
  ticketHoldersOnly: false,
  hasOrders: false,
  ...over,
});
const plan = (requested: PickupSlotInput[], current: ProductPickupSlot[] = [], events: ReadonlyMap<string, PickupEvent> = EVENTS) => {
  let n = 0;
  return planPickupSlots({ promoterId: PROMOTER, productId: PRODUCT, current, requested, events, nowMs: NOW, newId: () => `new-${++n}` });
};
const problem = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as { type: string }).type;
  }
  return 'ok';
};

describe('ADR-0646 현장 수령 시간대', () => {
  test('ADR-0646 ① 새 시간대는 더하고, 그대로인 것은 건드리지 않고, 빠진 것은 지운다', () => {
    const change = plan([input({ pickupSlotId: 'a' }), input({ eventId: LATE, startsAt: '2026-12-31T20:00:00+09:00', endsAt: '2026-12-31T22:00:00+09:00', ticketHoldersOnly: true })], [saved('a'), saved('b', { startsAt: new Date('2026-12-24T15:00:00+09:00') })]);
    expect(change.insert).toMatchObject([{ slotId: 'new-1', eventId: LATE, ticketHoldersOnly: true }]);
    expect([change.update, change.remove, change.unused]).toEqual([[], ['b'], ['b']]);
    expect(applySlotChange([saved('a'), saved('b')], change).map((s) => [s.slotId, s.hasOrders])).toEqual([['a', false], ['new-1', false]]);
  });

  test.each([
    ['없는 회차', input({ eventId: '00000000-0000-4000-8000-0000000000ff' })],
    ['남의 회차', input({ eventId: FOREIGN })],
    ['취소된 회차', input({ eventId: CANCELLED })],
    ['끝이 시작과 같음', input({ endsAt: '2026-12-24T17:00:00+09:00' })],
    ['공연 전날', input({ startsAt: '2026-12-23T23:59:00+09:00' })],
    ['공연 다음 날', input({ endsAt: '2026-12-25T00:01:00+09:00' })],
    ['이 상품에 없는 시간대 ID', input({ pickupSlotId: 'zzz' })],
  ])('ADR-0646 ② %s이면 422다', (_what, slot) => {
    expect(problem(() => plan([slot]))).toBe('product-pickup-slot-invalid');
  });

  test('ADR-0646 ③ 공연 당일의 처음과 끝은 되고, 자정을 넘기는 공연은 끝나는 날까지 된다', () => {
    expect(problem(() => plan([input({ startsAt: '2026-12-24T00:00:00+09:00', endsAt: '2026-12-25T00:00:00+09:00' })]))).toBe('ok');
    expect(problem(() => plan([input({ eventId: LATE, startsAt: '2027-01-01T01:00:00+09:00', endsAt: '2027-01-02T00:00:00+09:00' })]))).toBe('ok');
  });

  test('ADR-0646 ④ 지난 시간대는 새로 두지 못하지만, 저장된 그대로면 다른 칸을 고칠 때 막지 않는다', () => {
    const past = new Map([[EVENT, event('2026-11-20T19:00:00+09:00', '2026-11-20T21:00:00+09:00')]]);
    const window = { startsAt: '2026-11-20T17:00:00+09:00', endsAt: '2026-11-20T19:00:00+09:00' };
    expect(problem(() => plan([input(window)], [], past))).toBe('product-pickup-slot-invalid');
    expect(plan([input({ ...window, pickupSlotId: 'a' })], [saved('a', { startsAt: new Date(window.startsAt), endsAt: new Date(window.endsAt) })], past)).toEqual({ insert: [], update: [], remove: [], unused: [] });
  });

  test('ADR-0646 ⑤ 같은 시간대를 두 번 보내거나 한 시간대를 두 번 고치면 422다', () => {
    expect(problem(() => plan([input(), input()]))).toBe('product-pickup-slot-invalid');
    expect(problem(() => plan([input({ pickupSlotId: 'a' }), input({ pickupSlotId: 'a', endsAt: '2026-12-24T20:00:00+09:00' })], [saved('a')]))).toBe('product-pickup-slot-invalid');
    // 티켓 소지자 전용과 일반은 같은 시각이어도 다른 시간대다
    expect(problem(() => plan([input(), input({ ticketHoldersOnly: true })]))).toBe('ok');
  });

  test('ADR-0646 ⑥ 주문이 있는 시간대는 넓힐 수만 있다. 지우기, 줄이기, 회차 바꾸기는 409다', () => {
    const ordered = [saved('a', { hasOrders: true })];
    expect(plan([input({ pickupSlotId: 'a', startsAt: '2026-12-24T16:00:00+09:00', endsAt: '2026-12-24T20:00:00+09:00' })], ordered).unused).toEqual([]);
    expect(problem(() => plan([], ordered))).toBe('product-pickup-slot-in-use');
    expect(problem(() => plan([input({ pickupSlotId: 'a', endsAt: '2026-12-24T18:59:00+09:00' })], ordered))).toBe('product-pickup-slot-in-use');
    expect(problem(() => plan([input({ pickupSlotId: 'a', eventId: LATE, startsAt: '2026-12-31T20:00:00+09:00', endsAt: '2026-12-31T22:00:00+09:00' })], ordered))).toBe('product-pickup-slot-in-use');
  });

  test('ADR-0646 ⑦ 주문이 없다고 본 시간대를 줄이거나 옮기면 새 번호로 바꿔, 앞 시각을 보고 있던 팬의 주문이 새 시각으로 들어가지 않는다', () => {
    const change = plan([input({ pickupSlotId: 'a', endsAt: '2026-12-24T18:00:00+09:00' })], [saved('a')]);
    expect(change).toMatchObject({ insert: [{ slotId: 'new-1', endsAt: new Date('2026-12-24T18:00:00+09:00') }], update: [], remove: ['a'], unused: ['a'] });
    expect(applySlotChange([saved('a')], change).map((s) => s.slotId)).toEqual(['new-1']);
    // 넓히기만 하면 앞 시각의 약속이 그대로라 번호를 지킨다
    expect(plan([input({ pickupSlotId: 'a', endsAt: '2026-12-24T20:00:00+09:00' })], [saved('a')])).toMatchObject({ insert: [], update: [{ slotId: 'a' }], remove: [] });
  });

  test('ADR-0646 ⑧ 공연 날짜가 바뀌어 옛 시간대가 공연 당일이 아니게 됐으면 주문이 있어도 새 날짜로 옮긴다', () => {
    const postponed = new Map([[EVENT, event('2027-01-10T19:00:00+09:00', '2027-01-10T21:00:00+09:00')]]);
    const moved = input({ pickupSlotId: 'a', startsAt: '2027-01-10T17:00:00+09:00', endsAt: '2027-01-10T19:00:00+09:00' });
    expect(plan([moved], [saved('a', { hasOrders: true })], postponed)).toMatchObject({ update: [{ slotId: 'a' }], unused: [] });
  });

  test('ADR-0646 ⑨ 현장 수령을 받는 상품은 시간대가 있어야 게시된다. 초안과 숨김은 없어도 된다', () => {
    const ready = (status: string, fulfillments: string[], count: number) => problem(() => assertPickupReady({ status, fulfillments }, count));
    expect(ready('PUBLISHED', ['DELIVERY', 'PICKUP'], 0)).toBe('product-pickup-slots-required');
    expect([ready('PUBLISHED', ['PICKUP'], 1), ready('PUBLISHED', ['DELIVERY'], 0), ready('DRAFT', ['PICKUP'], 0), ready('HIDDEN', ['PICKUP'], 0)]).toEqual(['ok', 'ok', 'ok', 'ok']);
  });
});
