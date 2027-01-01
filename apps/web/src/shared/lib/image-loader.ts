// next/image 사용자 로더(docs/frontend.md §5.14.1 '이미지 경로는 하나다', ADR-0199 결정 4, BUILD_ORDER HOT-300).
// 계약의 이미지 주소(posterUrl·배너 imageUrl)는 파생본 묶음의 기준 주소이고, 파생본 하나는 {기준 주소}/{폭}.{avif|webp}다.
// Next.js 이미지 최적화(/_next/image)는 쓰지 않는다. 폭은 파생본 단계 가운데 요청한 폭 이상인 가장 작은 것이다.

/** 파생본 폭 단계 [가정](docs/data.md §1 'S3 공개 정적 객체') */
export const IMAGE_WIDTHS = [320, 640, 960, 1280] as const;
export type ImageFormat = 'avif' | 'webp';

/**
 * 모든 그림에 있는 가장 넓은 폭. 올릴 때 가로 800px 이상만 받고(공연·상품) 원본보다 넓은 파생본은 만들지 않는다(ADR-0257 결정 3).
 * 그림마다의 폭을 모르는 목록은 여기까지만 부른다. 없는 파일을 부르면 그림이 깨진다
 */
const ALWAYS_MADE_WIDTH = 640;

const madeWidths = (maxWidth: number) => IMAGE_WIDTHS.filter((w) => w <= maxWidth);

/** 기준 주소 → 파생본 주소. 요청한 폭 이상인 가장 작은 것이고, 없으면 만들어진 가장 넓은 것이다. 기준 주소 끝의 / 는 하나로 맞춘다 */
export function derivativeUrl(base: string, width: number, format: ImageFormat, maxWidth: number = ALWAYS_MADE_WIDTH): string {
  const made = madeWidths(maxWidth);
  return `${base.replace(/\/+$/, '')}/${made.find((w) => w >= width) ?? made.at(-1) ?? IMAGE_WIDTHS[0]}.${format}`;
}

/** 형식 하나의 srcset('…/320.avif 320w, …/640.avif 640w, …'). maxWidth는 계약의 가장 넓은 파생본 폭 */
export function derivativeSrcSet(base: string, format: ImageFormat, maxWidth: number = ALWAYS_MADE_WIDTH): string {
  return madeWidths(maxWidth)
    .map((w) => `${derivativeUrl(base, w, format, maxWidth)} ${w}w`)
    .join(', ');
}

/** next.config의 images.loaderFile이 쓰는 기본 로더(WebP). AVIF는 <picture>의 source가 따로 만든다 */
export default function imageLoader({ src, width }: { src: string; width: number; quality?: number }): string {
  return derivativeUrl(src, width, 'webp');
}
