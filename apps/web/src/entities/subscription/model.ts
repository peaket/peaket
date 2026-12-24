// 알림 신청(openapi SubscriptionState)을 화면에 그릴 때 쓰는 이름표(SCR-054, FR-004·018).
// 관심 공연 화면의 실제 목록과 미리보기 보드가 같은 이름을 쓰도록 한곳에 둔다.

/** 화면의 알림 종류(계약 kind OPEN·CANCELLATION) */
export type SubscriptionKind = 'open' | 'cancel';

/** 신청이 끝난 까닭(계약 endReason) */
export type SubscriptionEndReason = 'SENT_MAX' | 'BOOKED' | 'SALE_ENDED';

export const SUBSCRIPTION_KIND_LABEL: Record<SubscriptionKind, string> = { open: '오픈 알림', cancel: '취소표 알림' };
/** 배지 아이콘(키트 ic-이름) */
export const SUBSCRIPTION_KIND_ICON: Record<SubscriptionKind, 'bell' | 'ticket'> = { open: 'bell', cancel: 'ticket' };
/** 보내는 길(채널) 글. 웹 푸시를 켜지 않은 밤에는 이메일만 간다 */
export const SUBSCRIPTION_CHANNEL_TEXT = '웹 푸시·이메일';

/** 알림 신청 채널(openapi SubscriptionChannel). 이메일은 늘 보낸다 */
export type AlertChannel = 'WEB_PUSH' | 'INBOX' | 'PHONE';

/** 화면의 채널 선택(브라우저·계정 알림함·휴대폰) */
export interface AlertChannelChoice {
  browser: boolean;
  account: boolean;
  phone: boolean;
}

/**
 * 신청 알림을 문자로도 보내는가. 쓰지 않기로 정했다(소유자 결정 2026-12-25). 서버의 PEAKET_NOTIFY_SUBSCRIPTION_SMS와 함께 켠다(ADR-0557 결정 8).
 * 꺼져 있으면 설정 화면이 휴대폰 알림을 보이지 않고, 전에 저장한 선택도 쓰지 않는다
 */
export const PHONE_ALERTS_AVAILABLE: boolean = false;

export const DEFAULT_ALERT_CHANNELS: AlertChannelChoice = { browser: true, account: true, phone: false };

/** 계약의 channels 배열 → 화면 선택. 없거나 모양이 다르면 기본값 */
export function alertChannelsFromApi(raw: unknown): AlertChannelChoice {
  if (!Array.isArray(raw)) return { ...DEFAULT_ALERT_CHANNELS };
  const has = (c: AlertChannel) => raw.includes(c);
  return { browser: has('WEB_PUSH'), account: has('INBOX'), phone: has('PHONE') };
}

/** 화면 선택 → 계약의 channels 배열 */
export function alertChannelsToApi(choice: AlertChannelChoice): AlertChannel[] {
  const out: AlertChannel[] = [];
  if (choice.browser) out.push('WEB_PUSH');
  if (choice.account) out.push('INBOX');
  if (choice.phone) out.push('PHONE');
  return out;
}

export function hasAlertChannel(choice: AlertChannelChoice): boolean {
  return choice.browser || choice.account || choice.phone;
}

/** 끝난 까닭 글(d5 §5.28). 판매 종료로 끝난 신청에는 [다시 신청]을 두지 않는다 */
export const SUBSCRIPTION_END_TEXT: Record<SubscriptionEndReason, string> = {
  SENT_MAX: '취소표 알림을 5번 보내 신청을 마쳤습니다',
  BOOKED: '이 회차를 예매하셔서 신청을 마쳤습니다',
  SALE_ENDED: '판매가 끝나 신청을 마쳤습니다',
};

/** 계정 설정의 알림 수신 방법(마이페이지). 오픈·취소표 알림을 새로 신청할 때 이 값을 쓴다 */
export const ALERT_PREFERENCE_KEY = 'peaket.alertChannels.v1';
type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

function browserPreferenceStorage(): PreferenceStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 저장한 알림 수신 방법. 없거나 모양이 틀리면 기본값 */
export function readAlertChannelPreference(storage: PreferenceStorage | null | undefined = browserPreferenceStorage(), phoneAvailable = PHONE_ALERTS_AVAILABLE): AlertChannelChoice {
  if (!storage) return { ...DEFAULT_ALERT_CHANNELS };
  try {
    const raw = storage.getItem(ALERT_PREFERENCE_KEY);
    if (!raw) return { ...DEFAULT_ALERT_CHANNELS };
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== 'object') return { ...DEFAULT_ALERT_CHANNELS };
    const x = v as Partial<Record<keyof AlertChannelChoice, unknown>>;
    if (typeof x.browser !== 'boolean' || typeof x.account !== 'boolean' || typeof x.phone !== 'boolean') return { ...DEFAULT_ALERT_CHANNELS };
    const choice = { browser: x.browser, account: x.account, phone: x.phone && phoneAvailable };
    // 휴대폰만 골라 둔 사람은 고른 방법이 없어지므로 기본값으로 돌린다
    return hasAlertChannel(choice) ? choice : { ...DEFAULT_ALERT_CHANNELS };
  } catch {
    return { ...DEFAULT_ALERT_CHANNELS };
  }
}

export function writeAlertChannelPreference(choice: AlertChannelChoice, storage: PreferenceStorage | null | undefined = browserPreferenceStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(ALERT_PREFERENCE_KEY, JSON.stringify({ browser: choice.browser, account: choice.account, phone: choice.phone }));
  } catch {
    /* 저장하지 못하면 이 화면에서 고른 값을 쓰지 못하고 기본값으로 돌아간다 */
  }
}
