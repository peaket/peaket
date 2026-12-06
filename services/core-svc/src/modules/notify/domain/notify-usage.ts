// F-06-9 GAT-252 T1: 알림 원장 읽기 포트와 제공자 지표 계산(notify §4.10.3·§4.10.4·§11, ADR-0389 결정 4·5).
// - 원장(notification_delivery)의 SENT만 센다. 실패·DEAD·EXPIRED는 제공자가 받지 않았으므로 0원·0건이다 [가정].
// - KST 달·UTC 하루·KST 하루 경계를 서로 바꾸지 않는다. 달 비용은 now와 무관한 [monthStart, monthEnd)이고,
//   잔액 차감(textSinceBalance)만 [balanceAt, now] 상한을 쓴다. 그래서 확인 시각 뒤(미래 시각) 행은 달 비용에만 든다.
// - 원장 읽기 실패는 0이 아니다. 부르는 쪽(가드·폴러)이 마지막 값을 두거나 시계열을 만들지 않는다.
import { notifyKstDayRange, notifyMonthRangeKst, notifyUtcDayRange, type NotifyCostChannel } from './notify-cost.js';

export interface NotifyUsageWindow {
  /** KST 이번 달 1일 0시(UTC 순간) */
  readonly monthStart: Date;
  /** 다음 달 1일 0시 */
  readonly monthEnd: Date;
  /** SES 쿼터·평판용 UTC 하루 시작 */
  readonly utcDayStart: Date;
  /** Solapi 일일 한도용 KST 하루 시작 */
  readonly kstDayStart: Date;
  readonly now: Date;
  /** Solapi 잔액 확인 시각. 이 시각 뒤에 보낸 문자만 잔액에서 뺀다 */
  readonly balanceAt?: Date;
}

export interface NotifyUsageSnapshot {
  /** KST 이번 달 SENT를 실제 채널로 나눈 수. 값이 없는 채널은 빼도 된다 */
  readonly monthByChannel: Readonly<Partial<Record<NotifyCostChannel, number>>>;
  /** UTC 하루 EMAIL SENT */
  readonly emailUtcDay: number;
  /** 최근 24시간 EMAIL SENT */
  readonly email24h: number;
  /** KST 오늘 ALIMTALK·SMS·LMS SENT */
  readonly textKstDay: number;
  /** 잔액 확인 시각부터 지금까지 보낸 문자 수. 확인값이 없으면 없다 */
  readonly textSinceBalance?: number;
  /** 최근 24시간 SES Bounce 사건 */
  readonly sesBounce24h: number;
  /** 최근 24시간 SES Complaint 사건 */
  readonly sesComplaint24h: number;
}

export interface NotifyUsageLedger {
  /** 실제 PostgreSQL 읽기 실패는 던진다. 0으로 바꾸지 않는다 */
  read(window: NotifyUsageWindow): Promise<NotifyUsageSnapshot>;
}

/** 운영자가 콘솔에서 확인한 제공자 계정 상태(T4 전까지 환경 값). 없으면 그 게이지는 만들지 않는다 */
export interface NotifyProviderAccount {
  /** SES 하루 보내기 쿼터(통) */
  readonly sesDailyQuota?: number;
  /** Solapi 하루 보내기 한도(건) */
  readonly solapiDailyLimit?: number;
  /** 확인 시각에 보낼 수 있는 건수 */
  readonly solapiBalanceMessages?: number;
  /** 그 값을 확인한 시각 */
  readonly solapiBalanceAt?: Date;
}

export interface NotifyProviderGaugeValues {
  /** SES 쿼터 사용 비율. 쿼터 확인값이 없으면 없다 */
  readonly sesQuotaUsedRatio?: number;
  /** 24시간 반송률. 이메일이 없으면 0 */
  readonly sesBounceRatio: number;
  /** 24시간 스팸 신고율. 이메일이 없으면 0 */
  readonly sesComplaintRatio: number;
  /** Solapi 일일 한도 사용 비율. 한도 확인값이 없으면 없다 */
  readonly solapiDailyQuotaRatio?: number;
  /** 남은 보낼 수 있는 건수(0 아래는 0). 확인값이 없거나 오래되면 없다 */
  readonly solapiBalanceMessages?: number;
}

/** 원장 읽기 창을 만든다. 잔액 확인 시각이 있으면 함께 넘긴다 */
export function notifyUsageWindow(nowMs: number, balanceAt?: Date): NotifyUsageWindow {
  const month = notifyMonthRangeKst(nowMs);
  const utcDay = notifyUtcDayRange(nowMs);
  const kstDay = notifyKstDayRange(nowMs);
  return {
    monthStart: month.start,
    monthEnd: month.end,
    utcDayStart: utcDay.start,
    kstDayStart: kstDay.start,
    now: new Date(nowMs),
    ...(balanceAt ? { balanceAt } : {}),
  };
}

/**
 * 원장 스냅샷과 확인값으로 제공자 게이지 값을 만든다(순수 함수).
 * 확인값이 없는 지표는 `undefined`다(0을 만들지 않는다). 확인값의 24시간 신선도는 부르는 쪽(폴러)이 now로 본다.
 */
export function notifyProviderGaugeValues(snapshot: NotifyUsageSnapshot, account: NotifyProviderAccount): NotifyProviderGaugeValues {
  const quota = account.sesDailyQuota;
  const limit = account.solapiDailyLimit;
  const balance = account.solapiBalanceMessages;
  return {
    ...(quota !== undefined ? { sesQuotaUsedRatio: snapshot.emailUtcDay / quota } : {}),
    sesBounceRatio: snapshot.email24h > 0 ? snapshot.sesBounce24h / snapshot.email24h : 0,
    sesComplaintRatio: snapshot.email24h > 0 ? snapshot.sesComplaint24h / snapshot.email24h : 0,
    ...(limit !== undefined ? { solapiDailyQuotaRatio: snapshot.textKstDay / limit } : {}),
    ...(balance !== undefined ? { solapiBalanceMessages: Math.max(0, balance - (snapshot.textSinceBalance ?? 0)) } : {}),
  };
}
