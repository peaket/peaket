// 계정 단위 입장 기기(승인 설계: 활성 입장 기기 1대 + 예비 기기 2대, 한도 3대).
// 기기 키는 브라우저가 만들고 공개키만 서버에 등록한다. QR 서명 권한은 티켓별 device_key 바인딩으로 내려가며
// 계정에서 활성인 기기의 키만 티켓에 연결된다(스캐너 검증·동기화 계약은 기존 device_key를 그대로 쓴다).
export const ADMISSION_DEVICE_LIMIT = 3;
export const ADMISSION_DEVICE_NAME_MAX = 60;

export type AdmissionDevicePlatform = 'mobile' | 'tablet' | 'desktop';

/** 화면·API가 보는 입장 기기 한 대 */
export interface AdmissionDevice {
  readonly deviceId: string;
  /** QR v1 keyId(base64url 8바이트) */
  readonly keyId: string;
  readonly name: string;
  readonly platform: AdmissionDevicePlatform;
  readonly active: boolean;
  readonly createdAt: string;
  readonly lastUsedAt: string;
}

export interface AdmissionDeviceRegistrationInput {
  readonly accountId: string;
  /** 브라우저 프로필의 영구 식별자. 있으면 같은 기기 행의 키만 교체한다 */
  readonly clientDeviceId?: string;
  readonly keyId: Uint8Array;
  readonly publicKey: Uint8Array;
  readonly name: string;
  readonly platform: AdmissionDevicePlatform;
  readonly nowMs: number;
  /** 상한에 닿았을 때 이 기기를 지우고 새 기기를 등록한다(활성 기기를 지우면 새 기기가 활성이 된다) */
  readonly replaceDeviceId?: string;
}

export type AdmissionDeviceRegistrationResult =
  | { readonly kind: 'REGISTERED'; readonly device: AdmissionDevice; readonly unchanged: boolean; readonly replacedDeviceId?: string; readonly reboundTicketCount: number; readonly frozenTicketCount: number }
  | { readonly kind: 'LIMIT'; readonly limit: number }
  | { readonly kind: 'NOT_FOUND' };

export interface AdmissionDeviceActivationInput {
  readonly accountId: string;
  readonly deviceId: string;
  readonly nowMs: number;
}

export type AdmissionDeviceActivationResult =
  | { readonly kind: 'ACTIVATED'; readonly device: AdmissionDevice; readonly reboundTicketCount: number; readonly frozenTicketCount: number }
  | { readonly kind: 'NOT_FOUND' };

export interface AdmissionDeviceRemovalInput {
  readonly accountId: string;
  readonly deviceId: string;
  readonly nowMs: number;
}

export type AdmissionDeviceRemovalResult =
  | { readonly kind: 'REMOVED'; readonly removedDeviceId: string; readonly activeDevice: AdmissionDevice | null; readonly revokedTicketCount: number }
  | { readonly kind: 'NOT_FOUND' };

const PLATFORMS: readonly AdmissionDevicePlatform[] = ['mobile', 'tablet', 'desktop'];

export function isAdmissionDevicePlatform(v: unknown): v is AdmissionDevicePlatform {
  return typeof v === 'string' && (PLATFORMS as readonly string[]).includes(v);
}

/** 기기 이름은 사용자에게 보이는 표시 값일 뿐 인증에 쓰지 않는다. 빈 이름·긴 이름은 플랫폼 기본 이름·60자로 맞춘다 */
export function normalizeAdmissionDeviceName(raw: string, platform: AdmissionDevicePlatform): string {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (trimmed.length > 0) return trimmed.slice(0, ADMISSION_DEVICE_NAME_MAX);
  return platform === 'desktop' ? '데스크톱 브라우저' : platform === 'tablet' ? '태블릿 브라우저' : '모바일 브라우저';
}
