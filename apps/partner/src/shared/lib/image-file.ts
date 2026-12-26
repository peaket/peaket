// 고른 이미지 파일을 브라우저에서 먼저 보는 검사(ADR-0257 결정 4). 공연 이미지와 좌석맵 밑그림이 함께 쓴다. 안내용이고 서버가 다시 본다.
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const LONG_SIDE_MAX = 20_000;
const PIXELS_MAX = 40_000_000;

export const IMAGE_FILE_TEXT = {
  type: 'JPEG, PNG, WebP 이미지만 올릴 수 있습니다',
  size: '한 장에 10MB까지 올릴 수 있습니다',
  pixels: '긴 변 20,000px, 4,000만 화소를 넘는 이미지는 올릴 수 없습니다. 나눠서 올려 주세요',
  animated: '움직이는 이미지는 올릴 수 없습니다',
  unreadable: '이미지를 읽지 못했습니다. 다른 파일로 다시 올려 주세요',
} as const;

type Format = 'jpeg' | 'png' | 'webp';
const BY_TYPE: Record<string, Format> = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' };
const BY_EXT: Record<string, Format> = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp' };

function sniff(head: Uint8Array): Format | undefined {
  const at = (i: number, bytes: number[]) => bytes.every((b, k) => head[i + k] === b);
  if (at(0, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return 'webp';
  return undefined;
}

const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));

/** 움직이는 PNG(acTL 덩어리)·WebP(VP8X 움직임 표시나 ANIM 덩어리)인가. 앞부분만 본다 */
function animated(head: Uint8Array, f: Format): boolean {
  if (f === 'png') {
    // 덩어리를 차례로 건넌다: 길이(4) 종류(4) 내용 CRC(4). IDAT 앞에 acTL이 있으면 움직이는 PNG다
    for (let i = 8; i + 8 <= head.length; ) {
      const len = ((head[i]! << 24) | (head[i + 1]! << 16) | (head[i + 2]! << 8) | head[i + 3]!) >>> 0;
      const type = ascii(head, i + 4, 4);
      if (type === 'acTL') return true;
      if (type === 'IDAT') return false;
      i += 12 + len;
    }
    return false;
  }
  if (f === 'webp') {
    if (ascii(head, 12, 4) === 'VP8X' && head.length > 20 && (head[20]! & 0x02) !== 0) return true;
    for (let i = 12; i + 8 <= head.length; ) {
      if (ascii(head, i, 4) === 'ANIM') return true;
      const len = (head[i + 4]! | (head[i + 5]! << 8) | (head[i + 6]! << 16) | (head[i + 7]! << 24)) >>> 0;
      i += 8 + len + (len % 2);
    }
  }
  return false;
}

/** 파일 앞부분(처음 64KB 정도)·Content-Type·이름·크기로 본 문제. 형식은 앞부분·Content-Type·확장자가 모두 같아야 한다 */
export function fileIssue(o: { head: Uint8Array; type: string; name: string; size: number }): string | null {
  const f = sniff(o.head);
  const dot = o.name.lastIndexOf('.');
  const ext = dot >= 0 ? BY_EXT[o.name.slice(dot + 1).toLowerCase()] : undefined;
  if (f === undefined || f !== BY_TYPE[o.type.toLowerCase()] || f !== ext) return IMAGE_FILE_TEXT.type;
  if (o.size > IMAGE_MAX_BYTES) return IMAGE_FILE_TEXT.size;
  return animated(o.head, f) ? IMAGE_FILE_TEXT.animated : null;
}

/**
 * 파일 앞부분에 적힌 크기(PNG IHDR, WebP VP8X·VP8·VP8L, JPEG SOF). 모르면 undefined.
 * 화소 상한을 넘는 파일을 브라우저가 디코딩하다 멈추지 않게 디코딩 전에 본다
 */
export function headerSize(head: Uint8Array): { width: number; height: number } | undefined {
  const f = sniff(head);
  const u32 = (i: number) => ((head[i]! << 24) | (head[i + 1]! << 16) | (head[i + 2]! << 8) | head[i + 3]!) >>> 0;
  const u24le = (i: number) => head[i]! | (head[i + 1]! << 8) | (head[i + 2]! << 16);
  if (f === 'png' && head.length >= 24 && ascii(head, 12, 4) === 'IHDR') return { width: u32(16), height: u32(20) };
  if (f === 'webp' && head.length >= 30) {
    const kind = ascii(head, 12, 4);
    if (kind === 'VP8X') return { width: u24le(24) + 1, height: u24le(27) + 1 };
    if (kind === 'VP8 ' && head[23] === 0x9d && head[24] === 0x01 && head[25] === 0x2a) return { width: (head[26]! | (head[27]! << 8)) & 0x3fff, height: (head[28]! | (head[29]! << 8)) & 0x3fff };
    if (kind === 'VP8L' && head[20] === 0x2f) {
      const b = (i: number) => head[21 + i]!;
      return { width: 1 + (((b(1) & 0x3f) << 8) | b(0)), height: 1 + (((b(3) & 0x0f) << 10) | (b(2) << 2) | ((b(1) & 0xc0) >> 6)) };
    }
    return undefined;
  }
  if (f === 'jpeg') {
    // 표시(FF xx)를 차례로 건너며 SOF0~SOF15(DHT C4·JPG C8·DAC CC 제외)를 찾는다
    for (let i = 2; i + 9 < head.length; ) {
      if (head[i] !== 0xff) return undefined;
      const m = head[i + 1]!;
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01 || m === 0xff) {
        i += m === 0xff ? 1 : 2;
        continue;
      }
      const len = (head[i + 2]! << 8) | head[i + 3]!;
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: (head[i + 7]! << 8) | head[i + 8]!, height: (head[i + 5]! << 8) | head[i + 6]! };
      if (m === 0xda) return undefined;
      i += 2 + len;
    }
  }
  return undefined;
}

/** 디코딩하다 화면이 멈출 만큼 큰가 */
export const hasTooManyPixels = (width: number, height: number): boolean => Math.max(width, height) > LONG_SIDE_MAX || width * height > PIXELS_MAX;
