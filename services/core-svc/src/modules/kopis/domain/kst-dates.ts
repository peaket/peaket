// 보고 날짜 셈(한국 시각 날짜, ADR-0433 결정 5). 날짜는 'YYYY-MM-DD' 글자로 다룬다.

const KST_OFFSET_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;

/** 그 시각의 KST 날짜 */
export function kstDateOf(ms: number): string {
  return new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 날짜에 n일을 더한 날짜(음수면 뺀다) */
export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** 그 KST 날짜가 시작하는 시각(유닉스 ms) */
export function kstDayStartMs(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) - KST_OFFSET_MS;
}
