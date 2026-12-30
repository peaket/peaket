// 상품 사진(SCR-023, ADR-0674 결정 9)의 화면 검사와 문구. React·브라우저를 모르는 순수 함수만 둔다. 서버가 같은 기준으로 다시 본다.
import { isPreconditionFailed, isProblem, problemName } from '../../../shared/api/problem.ts';
import { fileIssue, hasTooManyPixels, headerSize, IMAGE_FILE_TEXT } from '../../../shared/lib/image-file.ts';

/** 형식과 크기를 읽을 만큼의 파일 앞부분(JPEG의 큰 EXIF 뒤까지 닿게) */
export const PICTURE_HEAD_BYTES = 256 * 1024;
const WIDTH_MIN = 800;
const ALT_MAX = 200;

const TEXT = {
  width: `가로 ${WIDTH_MIN}px 이상인 사진을 골라 주세요`,
  altMissing: '사진 설명을 적어 주세요',
  altLong: `사진 설명은 ${ALT_MAX}자까지 적을 수 있습니다`,
  stale: '다른 곳에서 이 상품을 먼저 고쳤습니다. 상품을 다시 연 뒤 바꿔 주세요',
  off: '사진 올리기는 아직 열지 않은 기능입니다',
  unavailable: '사진을 잠시 확인할 수 없습니다. 잠시 뒤 다시 올려 주세요',
  failed: '사진을 바꾸지 못했습니다. 잠시 뒤 다시 시도해 주세요',
} as const;

export function pictureIssue(file: { head: Uint8Array; type: string; name: string; size: number }): string | null {
  const issue = fileIssue(file);
  if (issue !== null) return issue;
  const size = headerSize(file.head);
  if (size === undefined) return null;
  if (hasTooManyPixels(size.width, size.height)) return IMAGE_FILE_TEXT.pixels;
  return size.width < WIDTH_MIN ? TEXT.width : null;
}

export function pictureAltIssue(alt: string): string | null {
  const length = [...alt.trim()].length;
  if (length === 0) return TEXT.altMissing;
  return length > ALT_MAX ? TEXT.altLong : null;
}

export function pictureProblemText(e: unknown): string {
  if (isPreconditionFailed(e)) return TEXT.stale;
  switch (problemName(e)) {
    case 'image-type-unsupported':
      return IMAGE_FILE_TEXT.type;
    case 'image-too-large':
      return IMAGE_FILE_TEXT.size;
    case 'image-spec-invalid': {
      const reason = isProblem(e) ? (e as { extensions?: Record<string, unknown> }).extensions?.reason : undefined;
      if (reason === 'DETAIL_SPEC') return TEXT.width;
      if (reason === 'PIXEL_LIMIT') return IMAGE_FILE_TEXT.pixels;
      if (reason === 'ALT_INVALID') return TEXT.altMissing;
      return IMAGE_FILE_TEXT.type;
    }
    case 'feature-off':
      return TEXT.off;
    case 'image-processing-unavailable':
      return TEXT.unavailable;
    default:
      return TEXT.failed;
  }
}

/** 파생본 묶음의 기준 주소에서 화면에 쓸 그림 하나 */
export const pictureFileUrl = (imageUrl: string, width: 320 | 640): string => `${imageUrl.replace(/\/+$/, '')}/${width}.webp`;
