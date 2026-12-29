// SCR-049 지급이 있는 날: 최근 지급 묶음을 지급일로 모아, 고른 날 앞뒤의 날을 고르게 한다.

export interface PayoutDay {
  /** 'YYYY-MM-DD'(KST) */
  date: string;
  /** 그날의 지급 묶음 수 */
  count: number;
  /** 승인을 기다리는 묶음 수 */
  awaiting: number;
}

/** 탭에 한 번에 보이는 날 수 */
const SHOWN = 7;

export function payoutDaysOf(batches: readonly { payoutDate: string; isAwaiting: boolean }[]): PayoutDay[] {
  const byDate = new Map<string, PayoutDay>();
  for (const { payoutDate, isAwaiting } of batches) {
    const day = byDate.get(payoutDate) ?? { date: payoutDate, count: 0, awaiting: 0 };
    byDate.set(payoutDate, { ...day, count: day.count + 1, awaiting: day.awaiting + (isAwaiting ? 1 : 0) });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** 고른 날을 가운데 두고 앞뒤 며칠. extras(오늘과 바로 앞뒤 지급일)는 묶음이 없어도 고를 수 있다 */
export function payoutDaysAround(days: readonly PayoutDay[], selected: string, extras: readonly string[]): PayoutDay[] {
  const missing = [...new Set([selected, ...extras])].filter((date) => !days.some((d) => d.date === date)).map((date) => ({ date, count: 0, awaiting: 0 }));
  const all = [...days, ...missing].sort((a, b) => a.date.localeCompare(b.date));
  const at = all.findIndex((d) => d.date === selected);
  const from = Math.max(0, Math.min(at - Math.floor(SHOWN / 2), all.length - SHOWN));
  return all.slice(from, from + SHOWN);
}
