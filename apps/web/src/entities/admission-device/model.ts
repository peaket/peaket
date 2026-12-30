// 입장 기기(계정 단위) 순수 모델. 화면·특징 모듈이 함께 쓰고 node 시험이 바로 읽는다(브라우저 API 없음).
export type AdmissionDevicePlatform = 'mobile' | 'tablet' | 'desktop';

export interface AdmissionDeviceView {
  readonly deviceId: string;
  readonly keyId: string;
  readonly name: string;
  readonly platform: AdmissionDevicePlatform;
  readonly active: boolean;
  readonly createdAt: string;
  readonly lastUsedAt: string;
}

/** 브라우저 프로필에 하나만 두는 입장 기기 키. 개인키는 추출 불가 CryptoKey이고 서버에는 공개키만 보낸다 */
export interface AdmissionDeviceKey {
  readonly keyId: string;
  readonly privateKey: CryptoKey;
  readonly publicKeyJwk: JsonWebKey;
  readonly createdAt: number;
  /** 브라우저 프로필의 영구 기기 식별자. 새 키가 만들어져도 같은 서버 기기 행을 갱신한다 */
  readonly clientDeviceId?: string;
  /** 마지막으로 서버가 확인해 준 이 브라우저의 기기 정보(오프라인 표시용 캐시) */
  readonly deviceId?: string;
  readonly active?: boolean;
  readonly name?: string;
  readonly platform?: AdmissionDevicePlatform;
  readonly lastUsedAt?: string;
}

/** 입장 기기 등록을 막는 사유(브라우저 판정·기능 자가 점검) */
export type AdmissionDeviceUnsupportedReason = 'in-app' | 'insecure-context' | 'no-webcrypto' | 'no-indexeddb' | 'storage-unavailable' | 'key-not-persisted' | 'unsupported-browser';

/** WalletLive → DeviceQr로 넘기는 현재 기기 상태 */
export interface AdmissionDeviceLiveState {
  readonly phase: 'loading' | 'ready' | 'limit' | 'offline' | 'error' | 'login' | 'unsupported';
  readonly key?: AdmissionDeviceKey;
  readonly device?: AdmissionDeviceView;
  readonly devices?: readonly AdmissionDeviceView[];
  readonly active?: boolean;
  readonly error?: string;
  /** 이 브라우저에서는 입장 기기 등록을 할 수 없는 까닭 */
  readonly unsupported?: { readonly reason: AdmissionDeviceUnsupportedReason; readonly canOpenInApp: boolean };
  /** 이번 확인으로 이 기기에 새로 이어진 표 수. 있으면 앞서 받은 표 목록이 낡았다 */
  readonly reboundTicketCount?: number;
  /** 활성 전환에 성공했지만 입장이 시작된 티켓은 기존 기기에 남은 경우의 안내 */
  readonly warning?: string;
  /** 이 기기를 활성 입장 기기로 바꾼다(온라인) */
  readonly activate?: () => Promise<void>;
  /** 자동 등록·확인을 다시 시도한다 */
  readonly retry?: () => void;
}

export interface DeviceSignals {
  readonly userAgent: string;
  readonly displayStandalone?: boolean;
  readonly maxTouchPoints?: number;
  readonly coarsePointer?: boolean;
}

const IOS = /iPhone|iPad|iPod/i;
const MAC = /Macintosh/i;
const ANDROID = /Android/i;
const MOBILE = /Android|Mobile|iPhone|iPad|iPod|Windows Phone/i;

/** 목록 아이콘용 플랫폼 구분. 보안 판정에는 쓰지 않는다 */
export function platformOfSignals(s: DeviceSignals): AdmissionDevicePlatform {
  const ipadAsMac = MAC.test(s.userAgent) && (s.maxTouchPoints ?? 0) > 1;
  if (IOS.test(s.userAgent) || ipadAsMac) return /iPad/i.test(s.userAgent) || ipadAsMac ? 'tablet' : 'mobile';
  if (ANDROID.test(s.userAgent) && !/Mobile/i.test(s.userAgent)) return 'tablet';
  if (MOBILE.test(s.userAgent) || s.coarsePointer === true) return 'mobile';
  return 'desktop';
}

function browserName(userAgent: string): string {
  if (/SamsungBrowser/i.test(userAgent)) return 'Samsung Internet';
  if (/Edg\//i.test(userAgent)) return 'Edge';
  if (/Firefox\//i.test(userAgent)) return 'Firefox';
  if (/Chrome\//i.test(userAgent) && !/CriOS/i.test(userAgent)) return 'Chrome';
  if (/CriOS/i.test(userAgent)) return 'Chrome';
  if (/Safari\//i.test(userAgent)) return 'Safari';
  return '브라우저';
}

function osName(s: DeviceSignals): string {
  if (/iPhone/i.test(s.userAgent)) return 'iPhone';
  if (/iPad/i.test(s.userAgent) || (MAC.test(s.userAgent) && (s.maxTouchPoints ?? 0) > 1)) return 'iPad';
  if (/Android/i.test(s.userAgent)) return 'Android';
  if (/Windows/i.test(s.userAgent)) return 'Windows';
  if (/Macintosh|Mac OS X/i.test(s.userAgent)) return 'macOS';
  if (/Linux/i.test(s.userAgent)) return 'Linux';
  return '';
}

/** 브라우저·OS·표시 방식으로 만든 기본 기기 이름(예: 'Chrome · Windows', 'Safari · iPhone 홈 화면 앱') */
export function deviceLabelOfSignals(s: DeviceSignals): string {
  const browser = browserName(s.userAgent);
  const os = osName(s);
  const base = os ? `${browser} · ${os}` : browser;
  return s.displayStandalone ? `${base} 홈 화면 앱` : base;
}

export function browserDeviceSignals(): DeviceSignals | undefined {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return undefined;
  const media = (q: string) => (typeof window.matchMedia === 'function' ? window.matchMedia(q).matches : false);
  return {
    userAgent: navigator.userAgent,
    displayStandalone: media('(display-mode: standalone)'),
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    coarsePointer: media('(pointer: coarse)'),
  };
}

/** 기기 이름 최대 길이(서버 계약과 같다) */
export const ADMISSION_DEVICE_NAME_MAX = 60;
export { ADMISSION_DEVICE_LIMIT } from './limit.ts';
/** 공용 기기 한 번 설정: 마이페이지에서 켜 두면 로그아웃 때 이 기기의 입장 기기 등록도 해제한다 */
export const ADMISSION_CLEAR_ON_LOGOUT_KEY = 'peaket.admissionDevice.clearOnLogout';
/** 브라우저 프로필 영구 기기 식별자(localStorage). 로그아웃·새로고침에도 유지한다 */
export const ADMISSION_CLIENT_DEVICE_ID_KEY = 'peaket.admissionDevice.id';
export const CLIENT_DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export function normalizeDeviceName(raw: string, platform: AdmissionDevicePlatform): string {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (trimmed.length > 0) return trimmed.slice(0, ADMISSION_DEVICE_NAME_MAX);
  return platform === 'desktop' ? '데스크톱 브라우저' : platform === 'tablet' ? '태블릿 브라우저' : '모바일 브라우저';
}

export function platformIcon(platform: AdmissionDevicePlatform): 'phone' | 'tablet' | 'monitor' {
  return platform === 'mobile' ? 'phone' : platform === 'tablet' ? 'tablet' : 'monitor';
}

export function findActiveDevice(items: readonly AdmissionDeviceView[]): AdmissionDeviceView | undefined {
  return items.find((d) => d.active);
}

/** 현재 브라우저 키와 같은 기기 행(목록을 받았을 때). 없으면 undefined */
export function currentDeviceOf(items: readonly AdmissionDeviceView[], keyId: string | undefined): AdmissionDeviceView | undefined {
  if (!keyId) return undefined;
  return items.find((d) => d.keyId === keyId);
}
