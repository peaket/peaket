// 입장 기기 등록 브라우저 판정(순수 함수). UA로 알려진 인앱 브라우저와 지원 브라우저 계열을 먼저 거르고,
// 실제 기능(WebCrypto P-256·추출 불가 키 저장)은 capability.ts의 자가 점검이 최종 판정한다.
import { detectInAppBrowser } from '../../shared/lib/in-app-browser.ts';
import type { AdmissionDeviceUnsupportedReason } from '../../entities/admission-device/model.ts';

export type BrowserSupport = { ok: true; canOpenInApp: false } | { ok: false; reason: Extract<AdmissionDeviceUnsupportedReason, 'in-app' | 'unsupported-browser'>; canOpenInApp: boolean };

const IOS_DEVICE = /iPhone|iPad|iPod/i;
const IOS_BROWSER = /Safari\/|CriOS\/|FxiOS\/|EdgiOS\//;
const IOS_VERSION = /(?:CPU (?:iPhone )?OS|OS) (\d+)[_.](\d+)/;
const VERSION = /Version\/(\d+)(?:\.(\d+))?/;
/** Chrome/ 토큰이 있어도 목표 목록 밖의 Chromium 파생 브라우저는 차단한다 */
const OTHER_CHROMIUM = /OPR\/|Vivaldi\/|YaBrowser\/|UCBrowser\/|Whale\/|Electron\/|HeadlessChrome\//i;

const atLeast = (major: number, minor: number, minMajor: number, minMinor: number): boolean => major > minMajor || (major === minMajor && minor >= minMinor);

/** Safari/iOS 최소 판: iOS·iPadOS Safari 16.4 */
const SAFARI_MIN = { major: 16, minor: 4 } as const;

function versionAtLeast(match: RegExpExecArray | null, min: { major: number; minor: number }): boolean | null {
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2] ?? 0);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor)) return null;
  return atLeast(major, minor, min.major, min.minor);
}

/**
 * 지원 브라우저 계열인지 본다. Chrome·Edge·Firefox·Samsung·Android Chrome은 판 번호를 박지 않고 기능 자가 점검에 맡긴다.
 * iOS/iPadOS WebKit 계열과 데스크톱 Safari는 16.4 이상만 허용한다. 알 수 없는 엔진·UA는 차단한다.
 */
export function browserSupportOf(userAgent: string | null | undefined): BrowserSupport {
  if (detectInAppBrowser(userAgent) !== null) return { ok: false, reason: 'in-app', canOpenInApp: true };
  const ua = (userAgent ?? '').trim();
  if (ua === '') return { ok: false, reason: 'unsupported-browser', canOpenInApp: false };

  if (IOS_DEVICE.test(ua)) {
    if (!IOS_BROWSER.test(ua)) return { ok: false, reason: 'unsupported-browser', canOpenInApp: false };
    const osOk = versionAtLeast(IOS_VERSION.exec(ua), SAFARI_MIN);
    const verOk = versionAtLeast(VERSION.exec(ua), SAFARI_MIN);
    if ((osOk ?? verOk) === true) return { ok: true, canOpenInApp: false };
    return { ok: false, reason: 'unsupported-browser', canOpenInApp: false };
  }

  if (/SamsungBrowser\//i.test(ua) || /Edg\//i.test(ua) || /Firefox\//i.test(ua) || (/Chrome\//i.test(ua) && !OTHER_CHROMIUM.test(ua))) {
    // Android·데스크톱 Chromium·Gecko 계열
    return { ok: true, canOpenInApp: false };
  }
  if (/Safari\//i.test(ua)) {
    if (versionAtLeast(VERSION.exec(ua), SAFARI_MIN) === true) return { ok: true, canOpenInApp: false };
    return { ok: false, reason: 'unsupported-browser', canOpenInApp: false };
  }
  return { ok: false, reason: 'unsupported-browser', canOpenInApp: false };
}
