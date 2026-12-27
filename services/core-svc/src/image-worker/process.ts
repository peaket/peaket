// F-10-2 image-worker 디코딩·다시 인코딩(계획 docs/review/plans/F-10-2.md §3, ASVS 5.1.1·5.2.1·5.2.2·5.2.6·14.2.8).
// 화소 상한은 디코딩 전에 헤더(sharp metadata)로 보고, 다시 인코딩하며 EXIF·GPS·XMP·iCCP를 지운다. 셸 명령을 부르지 않는다.
import sharp, { type Metadata } from 'sharp';
import { contentTypeOf, derivativeNamesFor, type ImageKindProto, targetWidth } from './derivatives.js';

export type ProcessResult =
  | { status: 'ACCEPTED'; width: number; height: number; derivatives: Map<string, Uint8Array> }
  | { status: 'REJECTED'; reason: 'UNSUPPORTED_TYPE' | 'TOO_LARGE' | 'TOO_SMALL' | 'MALWARE' };

const ALLOWED = new Set(['jpeg', 'png', 'webp']);
/** 원본 긴 변의 상한(px) */
const LONG_SIDE_MAX = 20_000;
/** 후기 사진의 짧은 변 최소 크기(docs/data.md §2 review_image, openapi createReviewImage 422 TOO_SMALL, IR-14). */
const REVIEW_MIN_SHORT_SIDE = 320;

interface Size {
  width: number;
  height: number;
}

const u16be = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const u32be = (b: Uint8Array, i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
const asciiAt = (b: Uint8Array, i: number, text: string) => [...text].every((c, n) => b[i + n] === c.charCodeAt(0));

function pngSize(b: Uint8Array): Size | undefined {
  if (b.length < 24 || b[0] !== 0x89 || !asciiAt(b, 1, 'PNG') || !asciiAt(b, 12, 'IHDR')) return undefined;
  return { width: u32be(b, 16), height: u32be(b, 20) };
}

function webpSize(b: Uint8Array): Size | undefined {
  if (b.length < 12 || !asciiAt(b, 0, 'RIFF') || !asciiAt(b, 8, 'WEBP')) return undefined;
  if (asciiAt(b, 12, 'VP8X') && b.length >= 30) return { width: 1 + b[24]! + (b[25]! << 8) + (b[26]! << 16), height: 1 + b[27]! + (b[28]! << 8) + (b[29]! << 16) };
  if (asciiAt(b, 12, 'VP8 ') && b.length >= 30) return { width: (b[26]! | (b[27]! << 8)) & 0x3fff, height: (b[28]! | (b[29]! << 8)) & 0x3fff };
  if (asciiAt(b, 12, 'VP8L') && b.length >= 25) {
    const bits = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return undefined;
}

/** 길이 칸 없이 표지만 있는 JPEG 구획(SOI·TEM·RST0~7) */
const isBareJpegMarker = (marker: number) => marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);
/** 폭·높이가 적힌 JPEG 구획(SOF0~2) */
const isJpegFrameMarker = (marker: number) => marker >= 0xc0 && marker <= 0xc2;

function jpegSize(b: Uint8Array): Size | undefined {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = b[i + 1]!;
    if (isBareJpegMarker(marker)) {
      i += 2;
      continue;
    }
    if (isJpegFrameMarker(marker)) return { width: u16be(b, i + 7), height: u16be(b, i + 5) };
    const len = u16be(b, i + 2);
    if (len < 2) return undefined;
    i += 2 + len;
  }
  return undefined;
}

/** 디코딩 전에 헤더만 읽어 폭·높이를 얻는다. 모르면 undefined(그때만 sharp metadata를 쓴다). */
const headerSize = (b: Uint8Array): Size | undefined => pngSize(b) ?? webpSize(b) ?? jpegSize(b);

const isTooLarge = ({ width, height }: Size, maxPixels: number) => Math.max(width, height) > LONG_SIDE_MAX || width * height > maxPixels;

/** 보이는 방향의 폭·높이. EXIF 방향 5~8은 90도 돌아간 그림이라 둘을 맞바꾼다 */
function displaySize(meta: Metadata, header: Size | undefined): Size {
  const width = meta.width ?? header?.width ?? 0;
  const height = meta.height ?? header?.height ?? 0;
  const isSideways = meta.orientation !== undefined && meta.orientation >= 5 && meta.orientation <= 8;
  return isSideways ? { width: height, height: width } : { width, height };
}

function encodeDerivative(o: { bytes: Uint8Array; kind: ImageKindProto; maxPixels: number }, size: Size, name: string): Promise<Buffer> {
  const target = targetWidth(name);
  const resize = o.kind === 'IMAGE_KIND_REVIEW_PHOTO' && size.height > size.width ? { height: target } : { width: target };
  const pipeline = sharp(o.bytes, { limitInputPixels: o.maxPixels, animated: false }).rotate().resize({ ...resize, withoutEnlargement: true });
  return name.endsWith('.avif') ? pipeline.avif({ quality: 50, effort: 4 }).toBuffer() : pipeline.webp({ quality: 80, effort: 4 }).toBuffer();
}

/** kind·원본 폭·높이로 파생본을 만든다. 원본보다 넓은 폭은 만들지 않는다. */
export async function processImage(o: { bytes: Uint8Array; kind: ImageKindProto; maxPixels: number }): Promise<ProcessResult> {
  const header = headerSize(o.bytes);
  if (header && isTooLarge(header, o.maxPixels)) return { status: 'REJECTED', reason: 'TOO_LARGE' };
  let meta: Metadata;
  try {
    meta = await sharp(o.bytes, { limitInputPixels: false, animated: false }).metadata();
  } catch {
    return { status: 'REJECTED', reason: 'UNSUPPORTED_TYPE' };
  }
  const size = displaySize(meta, header);
  const { width, height } = size;
  if (!ALLOWED.has(meta.format ?? '')) return { status: 'REJECTED', reason: 'UNSUPPORTED_TYPE' };
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return { status: 'REJECTED', reason: 'UNSUPPORTED_TYPE' };
  if (isTooLarge(size, o.maxPixels)) return { status: 'REJECTED', reason: 'TOO_LARGE' };
  // 후기 사진은 짧은 변 320px 이상만 받는다(IR-14). 공연·배너에는 이 규칙이 없다.
  if (o.kind === 'IMAGE_KIND_REVIEW_PHOTO' && Math.min(width, height) < REVIEW_MIN_SHORT_SIDE) return { status: 'REJECTED', reason: 'TOO_SMALL' };
  const names = derivativeNamesFor(o.kind, width, height);
  const derivatives = new Map<string, Uint8Array>();
  try {
    for (const name of names) {
      const out = await encodeDerivative(o, size, name);
      derivatives.set(name, new Uint8Array(out));
      // contentTypeOf는 이름의 확장자와 실제 인코딩이 같은지 한 번 더 확인한다.
      if (!contentTypeOf(name)) return { status: 'REJECTED', reason: 'UNSUPPORTED_TYPE' };
    }
  } catch {
    return { status: 'REJECTED', reason: 'UNSUPPORTED_TYPE' };
  }
  return { status: 'ACCEPTED', width, height, derivatives };
}
