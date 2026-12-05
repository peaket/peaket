// F-06-1-wallet 슬롯 시각 계산(생산자·가드가 같은 값을 본다). KST(UTC+9) 고정, 한국은 서머타임이 없다.
// 정본: docs/design/d5-screen-blueprint.md §9.1·§9.1.1, docs/features/notify.md §4.15, 계획 §15.2.
import type { NotifyEvent } from '../domain/fan-notify-ports.js';
import type { WalletReminderSlot } from '../domain/wallet-reminder.js';

export const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;

const DAY_MS = 24 * 60 * 60 * 1_000;

/** 그 순간의 KST 달력 날짜와 시각 */
const kstParts = (at: Date): { year: number; month: number; day: number; hour: number; minute: number } => {
  const d = new Date(at.getTime() + KST_OFFSET_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes() };
};

/** KST 달력 날짜의 시각. `dayOffset`은 그 날짜에서 더할 일 수다 */
const kstAt = (at: Date, dayOffset: number, hour: number): Date => {
  const p = kstParts(at);
  return new Date(Date.UTC(p.year, p.month, p.day + dayOffset, hour, 0, 0) - KST_OFFSET_MS);
};

/** 밤(21:00 이상 08:00 미만 KST)이면 그 시각 바로 앞의 20:00으로 당긴다 */
const pullOutOfNight = (at: Date): Date => {
  const hour = kstParts(at).hour;
  if (hour >= 21) return kstAt(at, 0, 20);
  if (hour < 8) return kstAt(at, -1, 20);
  return at;
};

type EventSchedule = Pick<NotifyEvent, 'startsAt' | 'entryOpensAt'>;

/** 입장 시작. `entry_opens_at`이 없으면 `starts_at`을 입장 시작으로 본다(ADR-0438 결정 2) */
export const entryStartsAtOf = (e: EventSchedule): Date => e.entryOpensAt ?? e.startsAt;

/** 슬롯 하나의 KST 시각(계획 §15.2) */
export function walletReminderSlotAt(e: EventSchedule, slot: WalletReminderSlot): Date {
  switch (slot) {
    case 'D-1':
      // 회차 시작일(KST) 전날 18:00
      return kstAt(e.startsAt, -1, 18);
    case 'DAY': {
      // 회차 시작일(KST) 09:00. 입장이 10:00 KST 전이면 08:00
      const entry = kstParts(entryStartsAtOf(e));
      return kstAt(e.startsAt, 0, entry.hour * 60 + entry.minute < 10 * 60 ? 8 : 9);
    }
    case '24H': {
      // 입장 24시간 전. 밤이면 바로 앞의 20:00(KST)
      const at = new Date(entryStartsAtOf(e).getTime() - DAY_MS);
      return pullOutOfNight(at);
    }
  }
}
