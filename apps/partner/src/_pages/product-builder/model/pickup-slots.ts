// 현장 수령 시간대 칸의 값과 검사(SCR-023, ADR-0646). 서버가 같은 규칙으로 다시 검사한다(core-svc domain/pickup-slot.ts).
import type { PartnerPickupSlot, PartnerPickupSlotInput } from '@/shared/api/partner-live';
import { kstInputToIso, kstInputValue } from '../../../shared/lib/kst.ts';

/** 상품 하나의 시간대 수 상한(openapi PartnerProductCreate.pickupSlots) */
export const PICKUP_SLOTS_MAX = 50;

export interface PickupSlotValue {
  /** 화면에서 줄을 가르는 값. 저장된 시간대는 그 ID다 */
  key: string;
  pickupSlotId: string | null;
  productionId: string;
  productionTitle: string | null;
  eventId: string;
  /** 고른 회차의 시작과 끝. 저장된 시간대를 막 불러왔을 때는 모른다 */
  event: PickupEventTimes | null;
  /** datetime-local 값(KST) */
  startsAt: string;
  endsAt: string;
  ticketHoldersOnly: boolean;
  /** 이 시간대로 주문한 적이 있다. 지우거나 줄이지 못한다 */
  hasOrders: boolean;
}

export interface PickupEventTimes {
  startsAt: string;
  endsAt: string;
}

const HOUR_MS = 3_600_000;
/** 회차를 고르면 넣어 줄 시간대: 공연 시작 2시간 전부터 시작까지 [가정]. 파트너가 고친다 */
const DEFAULT_LEAD_HOURS = 2;

export const emptyPickupSlot = (key: string): PickupSlotValue => ({
  key,
  pickupSlotId: null,
  productionId: '',
  productionTitle: null,
  eventId: '',
  event: null,
  startsAt: '',
  endsAt: '',
  ticketHoldersOnly: false,
  hasOrders: false,
});

export const pickupSlotValueOf = (s: PartnerPickupSlot): PickupSlotValue => ({
  key: s.pickupSlotId,
  pickupSlotId: s.pickupSlotId,
  productionId: s.productionId ?? '',
  productionTitle: s.productionTitle,
  eventId: s.eventId,
  event: null,
  startsAt: kstInputValue(s.startsAt),
  endsAt: kstInputValue(s.endsAt),
  ticketHoldersOnly: s.ticketHoldersOnly,
  hasOrders: s.hasOrders,
});

/** 회차를 고른 시간대. 공연 전날 늦게 시작하는 시간대가 되지 않게 공연 당일 0시보다 앞당기지 않는다 */
export function withPickupEvent(slot: PickupSlotValue, eventId: string, event: PickupEventTimes | null): PickupSlotValue {
  if (event === null) return { ...slot, eventId, event };
  const start = new Date(event.startsAt).getTime();
  const dayStart = new Date(`${kstInputValue(event.startsAt).slice(0, 10)}T00:00:00+09:00`).getTime();
  return {
    ...slot,
    eventId,
    event,
    startsAt: kstInputValue(new Date(Math.max(dayStart, start - DEFAULT_LEAD_HOURS * HOUR_MS)).toISOString()),
    endsAt: kstInputValue(event.startsAt),
  };
}

const isSaved = (slot: PickupSlotValue, saved: readonly PartnerPickupSlot[]): boolean => {
  const before = saved.find((s) => s.pickupSlotId === slot.pickupSlotId);
  return (
    before !== undefined && before.eventId === slot.eventId && kstInputValue(before.startsAt) === slot.startsAt && kstInputValue(before.endsAt) === slot.endsAt && before.ticketHoldersOnly === slot.ticketHoldersOnly
  );
};

/** 줄마다의 오류. 저장된 그대로인 줄은 지난 것이어도 보지 않는다 */
export function pickupSlotErrors(slots: readonly PickupSlotValue[], saved: readonly PartnerPickupSlot[], nowMs: number): Record<string, string> {
  const errors: Record<string, string> = {};
  const windows = new Set<string>();
  for (const slot of slots) {
    const window = [slot.eventId, slot.startsAt, slot.endsAt, slot.ticketHoldersOnly].join('|');
    const error = isSaved(slot, saved) ? null : slotError(slot, nowMs);
    if (error) errors[slot.key] = error;
    else if (windows.has(window)) errors[slot.key] = '위에 같은 시간대가 있습니다';
    windows.add(window);
  }
  return errors;
}

function slotError(slot: PickupSlotValue, nowMs: number): string | null {
  if (!slot.productionId && !slot.eventId) return '공연을 골라 주세요';
  if (!slot.eventId) return '회차를 골라 주세요';
  if (!slot.startsAt || !slot.endsAt) return '시작과 끝 시각을 모두 적어 주세요';
  const start = Date.parse(kstInputToIso(slot.startsAt));
  const end = Date.parse(kstInputToIso(slot.endsAt));
  if (!(end > start)) return '끝 시각이 시작 시각보다 늦어야 합니다';
  if (end <= nowMs) return '이미 지난 시간대입니다';
  if (slot.event !== null) {
    const firstDay = kstInputValue(slot.event.startsAt).slice(0, 10);
    const lastDay = kstInputValue(slot.event.endsAt).slice(0, 10);
    const lastMidnight = Date.parse(`${lastDay}T00:00:00+09:00`) + 24 * HOUR_MS;
    if (slot.startsAt.slice(0, 10) < firstDay || end > lastMidnight) return '공연 당일 안의 시각으로 적어 주세요';
  }
  return null;
}

export const toPickupSlotInput = (slot: PickupSlotValue): PartnerPickupSlotInput => ({
  ...(slot.pickupSlotId === null ? {} : { pickupSlotId: slot.pickupSlotId }),
  eventId: slot.eventId,
  startsAt: new Date(kstInputToIso(slot.startsAt)).toISOString(),
  endsAt: new Date(kstInputToIso(slot.endsAt)).toISOString(),
  ticketHoldersOnly: slot.ticketHoldersOnly,
});
