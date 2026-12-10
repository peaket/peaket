// F-06-9 알림 비용·예산(notify §4.10.4, ADR-0389). 단가는 2026-11-26 공개 값이고 계약 때 다시 본다.
// 이메일은 SES Essentials 1,000통당 0.16달러를 원화로 환산한 값이다(환율 1,400원 [가정], 환경 값으로 바꾼다).
// F-06-9 T1(GAT-252): 월 예산은 파드 메모리가 아니라 알림 원장(notification_delivery)의 KST 이번 달 SENT를 센다.
export type NotifyCostChannel = 'EMAIL' | 'ALIMTALK' | 'SMS' | 'LMS';

export const NOTIFY_SES_USD_PER_MESSAGE = 0.16 / 1_000;
export const NOTIFY_DEFAULT_KRW_PER_USD = 1_400;

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export interface NotifyTimeRange {
  start: Date;
  end: Date;
}

export function notifyUnitCostKrw(channel: NotifyCostChannel, krwPerUsd = NOTIFY_DEFAULT_KRW_PER_USD): number {
  switch (channel) {
    case 'ALIMTALK':
      return 13;
    case 'SMS':
      return 18;
    case 'LMS':
      return 45;
    case 'EMAIL':
      return NOTIFY_SES_USD_PER_MESSAGE * krwPerUsd;
  }
}

/** 채널별 SENT 수를 원 단가로 더한다. 반올림하지 않는다(게이지는 실수) */
export function notifyCostKrwOfCounts(counts: Readonly<Partial<Record<NotifyCostChannel, number>>>, krwPerUsd = NOTIFY_DEFAULT_KRW_PER_USD): number {
  let total = 0;
  for (const channel of ['EMAIL', 'ALIMTALK', 'SMS', 'LMS'] as const) total += (counts[channel] ?? 0) * notifyUnitCostKrw(channel, krwPerUsd);
  return total;
}

/** KST 달 `[1일 0시, 다음 달 1일 0시)`의 UTC 순간. notification_delivery의 sent_at 월 파티션 하나에 떨어진다 */
export function notifyMonthRangeKst(nowMs: number): NotifyTimeRange {
  const d = new Date(nowMs + KST_OFFSET_MS);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - KST_OFFSET_MS;
  const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - KST_OFFSET_MS;
  return { start: new Date(start), end: new Date(end) };
}

/** UTC 하루 `[0시, 다음 0시)`. SES 쿼터·평판용이다. KST 하루와 바꾸지 않는다 */
export function notifyUtcDayRange(nowMs: number): NotifyTimeRange {
  const d = new Date(nowMs);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return { start: new Date(start), end: new Date(start + 24 * HOUR_MS) };
}

/** KST 하루 `[0시, 다음 0시)`. Solapi 일일 한도용이다. UTC 하루와 바꾸지 않는다 */
export function notifyKstDayRange(nowMs: number): NotifyTimeRange {
  const d = new Date(nowMs + KST_OFFSET_MS);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - KST_OFFSET_MS;
  return { start: new Date(start), end: new Date(start + 24 * HOUR_MS) };
}

/** KST 기준 월 키(YYYY-MM). 예전 메모리 예산이 썼다. 새 예산은 notifyMonthRangeKst가 정본이다 */
export function notifyMonthKeyKst(nowMs: number): string {
  const d = new Date(nowMs + KST_OFFSET_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
