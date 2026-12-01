// 홈 배너 이미지의 순수 규칙(SCR-068 [홈 구성], ADR-0062 결정 38, ADR-0148 결정 7, d5 §7.16).
// ops-svc는 형식·용량을 먼저 보고(415·413), 규격(가로 1,240×400px 이상)은 core-svc image-worker 결과로 판단한다(422).
// 값은 core-svc 공연 이미지 기준과 같다. 두 서비스가 같은 숫자를 각자 들고 있는 것은 계약 경계라서다(생성물로 공유하지 않는다).
export const HOME_BANNER_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
/** multipart 봉투(칸 이름·경계·파일 이름) 여유 [가정] */
export const HOME_BANNER_IMAGE_ENVELOPE_BYTES = 64 * 1024;
export const HOME_BANNER_MIN_WIDTH = 1_240;
export const HOME_BANNER_MIN_HEIGHT = 400;
export const HOME_BANNER_MULTIPART_BULKHEAD = { name: 'ops-home-banner', limit: 4, retryAfterSeconds: 10 } as const;

export type BannerImageFormat = 'jpeg' | 'png' | 'webp';
export type BannerImageRejectReason = 'TYPE' | 'TOO_LARGE' | 'TOO_SMALL' | 'MALWARE' | 'UNKNOWN';

/** 파일 앞부분(매직 바이트)이 가리키는 형식. JPEG FF D8 FF, PNG 89 50 4E 47 0D 0A 1A 0A, WebP RIFF????WEBP */
export function sniffImageFormat(head: Uint8Array): BannerImageFormat | undefined {
  const at = (i: number, bytes: number[]) => bytes.every((b, k) => head[i + k] === b);
  if (head.length >= 3 && at(0, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (head.length >= 8 && at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (head.length >= 12 && at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return 'webp';
  return undefined;
}

const BY_TYPE: Record<string, BannerImageFormat> = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' };
const BY_EXT: Record<string, BannerImageFormat> = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp' };

/** Content-Type·확장자·파일 앞부분이 모두 같은 형식이면 그 형식, 하나라도 다르면 undefined(415) */
export function agreedImageFormat(head: Uint8Array, contentType: string, fileName: string): BannerImageFormat | undefined {
  const sniffed = sniffImageFormat(head);
  const byType = BY_TYPE[contentType.split(';')[0]!.trim().toLowerCase()];
  const dot = fileName.lastIndexOf('.');
  const byExt = dot >= 0 ? BY_EXT[fileName.slice(dot + 1).toLowerCase()] : undefined;
  return sniffed !== undefined && sniffed === byType && sniffed === byExt ? sniffed : undefined;
}
