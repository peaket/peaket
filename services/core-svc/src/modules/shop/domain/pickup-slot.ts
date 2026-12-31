// 현장 수령 시간대의 규칙(ADR-0646, ADR-0301 결정 4, docs/data.md pickup_slot).
// 파트너가 상품과 함께 보낸 시간대 목록을 지금 목록과 견주어 더할 것·고칠 것·지울 것으로 나눈다.
import type { PickupSlotRecord } from './merch-order.js';
import { addDays, kstDateOnly, kstDayStart } from './merch.js';
import { ProductProblem } from './product.js';

/** 상품 하나의 수령 시간대 수 상한 [가정](openapi PartnerProductCreate.pickupSlots) */
export const PICKUP_SLOTS_MAX = 50;

/** 상품에 저장된 시간대. hasOrders는 이 시간대로 주문한 적이 있는가다(결제하지 않은 주문도 센다) */
export interface ProductPickupSlot extends PickupSlotRecord {
  hasOrders: boolean;
}

/** 파트너가 보낸 시간대. 이미 있는 것을 고치면 pickupSlotId를 함께 보낸다 */
export interface PickupSlotInput {
  pickupSlotId?: string | undefined;
  eventId: string;
  startsAt: string;
  endsAt: string;
  ticketHoldersOnly?: boolean | undefined;
}

/** 시간대를 걸 회차 */
export interface PickupEvent {
  promoterId: string;
  productionId: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  isCancelled: boolean;
}

/** 저장소가 한 트랜잭션에서 바꿀 것. unused에 든 시간대에 주문이 생겼으면 아무것도 바꾸지 않는다 */
export interface PickupSlotChange {
  insert: PickupSlotRecord[];
  update: PickupSlotRecord[];
  remove: string[];
  /** 주문이 하나도 없어야 바꿀 수 있는 시간대 ID(지우기, 줄이기, 회차 바꾸기) */
  unused: string[];
}

export const NO_SLOT_CHANGE: PickupSlotChange = { insert: [], update: [], remove: [], unused: [] };

const invalid = (title: string) => new ProductProblem('product-pickup-slot-invalid', 422, title);
export const pickupSlotInUse = () => new ProductProblem('product-pickup-slot-in-use', 409, '주문이 있는 수령 시간대는 지우거나 줄일 수 없습니다');

/** 현장 수령을 받는 상품을 게시하려면 시간대가 있어야 한다. 없으면 팬이 현장 수령으로 주문할 수 없다 */
export function assertPickupReady(p: { status: string; fulfillments: readonly string[] }, slotCount: number): void {
  if (p.status === 'PUBLISHED' && p.fulfillments.includes('PICKUP') && slotCount === 0) {
    throw new ProductProblem('product-pickup-slots-required', 422, '현장 수령을 받으려면 수령 시간대가 하나 이상 필요합니다');
  }
}

/** 공연 당일(한국 시각)의 시작과 끝. 자정을 넘기는 공연은 끝나는 날까지다 */
function eventDaysOf(e: PickupEvent): { from: number; to: number } {
  return { from: kstDayStart(kstDateOnly(e.startsAt)).getTime(), to: kstDayStart(addDays(kstDateOnly(e.endsAt), 1)).getTime() };
}

const isWithin = (slot: Pick<PickupSlotRecord, 'startsAt' | 'endsAt'>, days: { from: number; to: number }): boolean => slot.startsAt.getTime() >= days.from && slot.endsAt.getTime() <= days.to;

const isSame = (a: PickupSlotRecord, b: PickupSlotRecord): boolean =>
  a.eventId === b.eventId && a.startsAt.getTime() === b.startsAt.getTime() && a.endsAt.getTime() === b.endsAt.getTime() && a.ticketHoldersOnly === b.ticketHoldersOnly;

/** 이미 받은 주문의 약속을 깨지 않는가: 같은 회차이고 앞뒤로 넓히기만 했다 */
const keepsPromise = (before: PickupSlotRecord, after: PickupSlotRecord): boolean =>
  before.eventId === after.eventId && after.startsAt.getTime() <= before.startsAt.getTime() && after.endsAt.getTime() >= before.endsAt.getTime();

/**
 * 보낸 목록이 저장할 목록 전체다. 빠진 시간대는 지운다. 그대로인 시간대는 지난 것이어도 다시 검사하지 않는다.
 * 주문이 없는 시간대를 줄이거나 옮기면 지우고 새로 만든다. 주문이 있는 시간대는 넓힐 수만 있다. 다만 공연 날짜가 바뀌어 옛 시간대가 공연 당일이 아니게 됐으면 새 날짜로 옮길 수 있다.
 * @throws ProductProblem 422 product-pickup-slot-invalid · 409 product-pickup-slot-in-use
 */
export function planPickupSlots(i: {
  promoterId: string;
  productId: string;
  current: readonly ProductPickupSlot[];
  requested: readonly PickupSlotInput[];
  events: ReadonlyMap<string, PickupEvent>;
  nowMs: number;
  newId: () => string;
}): PickupSlotChange {
  const change: PickupSlotChange = { insert: [], update: [], remove: [], unused: [] };
  const currentById = new Map(i.current.map((s) => [s.slotId, s]));
  const kept = new Set<string>();
  const windows = new Set<string>();

  for (const r of i.requested) {
    const id = r.pickupSlotId?.toLowerCase();
    const before = id === undefined ? undefined : currentById.get(id);
    if (id !== undefined && (!before || kept.has(id))) throw invalid('이 상품에 없는 수령 시간대입니다');
    const slot: PickupSlotRecord = {
      slotId: before?.slotId ?? i.newId(),
      productId: i.productId,
      eventId: r.eventId.toLowerCase(),
      startsAt: new Date(r.startsAt),
      endsAt: new Date(r.endsAt),
      ticketHoldersOnly: r.ticketHoldersOnly ?? false,
    };
    const window = `${slot.eventId}|${slot.startsAt.getTime()}|${slot.endsAt.getTime()}|${slot.ticketHoldersOnly}`;
    if (windows.has(window)) throw invalid('같은 수령 시간대가 두 번 들어 있습니다');
    windows.add(window);
    if (before) kept.add(before.slotId);
    if (before && isSame(before, slot)) continue;

    const event = i.events.get(slot.eventId);
    if (!event || event.promoterId !== i.promoterId) throw invalid('수령 시간대의 회차를 찾을 수 없습니다');
    if (event.isCancelled) throw invalid('취소된 회차에는 수령 시간대를 둘 수 없습니다');
    if (slot.endsAt.getTime() <= slot.startsAt.getTime()) throw invalid('수령 시간대의 끝이 시작보다 늦어야 합니다');
    if (slot.endsAt.getTime() <= i.nowMs) throw invalid('이미 지난 수령 시간대입니다');
    const days = eventDaysOf(event);
    if (!isWithin(slot, days)) throw invalid('수령 시간대는 공연 당일 안에 있어야 합니다');

    if (!before) {
      change.insert.push(slot);
      continue;
    }
    const hasEventMoved = before.eventId === slot.eventId && !isWithin(before, days);
    if (!keepsPromise(before, slot)) {
      if (!before.hasOrders) {
        // 같은 번호로 시각만 옮기면, 앞 시각을 보고 주문하던 팬이 고르지 않은 시각에 묶인다. 새 번호로 바꾸면 그 주문은 422를 받는다
        change.remove.push(before.slotId);
        change.unused.push(before.slotId);
        change.insert.push({ ...slot, slotId: i.newId() });
        continue;
      }
      if (!hasEventMoved) throw pickupSlotInUse();
    }
    change.update.push(slot);
  }

  for (const s of i.current) {
    if (kept.has(s.slotId)) continue;
    if (s.hasOrders) throw pickupSlotInUse();
    change.remove.push(s.slotId);
    change.unused.push(s.slotId);
  }
  return change;
}

/** 바꾼 뒤의 목록. 이른 차례다 */
export function applySlotChange(current: readonly ProductPickupSlot[], change: PickupSlotChange): ProductPickupSlot[] {
  const updated = new Map(change.update.map((s) => [s.slotId, s]));
  return [...current.filter((s) => !change.remove.includes(s.slotId)).map((s) => ({ ...s, ...updated.get(s.slotId) })), ...change.insert.map((s) => ({ ...s, hasOrders: false }))].sort(bySlotStart);
}

export const bySlotStart = (a: PickupSlotRecord, b: PickupSlotRecord): number => a.startsAt.getTime() - b.startsAt.getTime() || a.slotId.localeCompare(b.slotId);
