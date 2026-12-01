// F-06-9 알림 비용·예산(notify §4.10.4, ADR-0389). 단가는 2026-11-26 공개 값이고 계약 때 다시 본다.
// 이메일은 SES Essentials 1,000통당 0.16달러를 원화로 환산한 값이다(환율 1,400원 [가정], 환경 값으로 바꾼다).
export type NotifyCostChannel = 'EMAIL' | 'ALIMTALK' | 'SMS' | 'LMS';

export const NOTIFY_SES_USD_PER_MESSAGE = 0.16 / 1_000;
export const NOTIFY_DEFAULT_KRW_PER_USD = 1_400;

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

/** KST 기준 월 키(YYYY-MM). 예산은 달력 월 단위로 센다 */
export function notifyMonthKeyKst(nowMs: number): string {
  const d = new Date(nowMs + 9 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
