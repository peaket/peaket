// 파트너 API 파일들이 함께 쓰는 것: 실행부 늦게 가져오기, 멱등 키, 내려받은 파일.

export interface DownloadedFile {
  blob: Blob;
  filename: string;
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // randomUUID는 HTTPS 문서에만 있다. 그 밖의 문서(로컬 개발 주소 등)의 대체값. 서버는 UUIDv4만 받는다.
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** CSV는 api-client가 text로 읽고, XLSX·PDF는 Blob으로 읽는다. 화면은 둘 다 파일로 내려받는다. */
export function asBlob(data: Blob | string, headers: Headers): Blob {
  if (data instanceof Blob) return data;
  return new Blob([data], { type: headers.get('content-type') ?? 'text/csv; charset=utf-8' });
}

/**
 * Content-Disposition에서 파일 이름을 고른다. `filename*=UTF-8''…`(RFC 5987, 한글 이름)을 먼저 보고,
 * 없으면 `filename="…"`을 쓴다. 둘 다 없으면 fallback이다.
 */
export function filenameOf(headers: Headers, fallback: string): string {
  const cd = headers.get('content-disposition');
  if (!cd) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  if (star?.[1]) return decodeURIComponent(star[1]);
  const plain = /filename="?([^";]+)"?/i.exec(cd);
  return plain?.[1] ? decodeURIComponent(plain[1]) : fallback;
}

export const load = () => import('@/shared/api');
