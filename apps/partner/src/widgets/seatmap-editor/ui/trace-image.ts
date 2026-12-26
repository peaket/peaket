// 밑그림 파일을 검사하고 그릴 수 있게 푼다(ADR-0608 결정 2).
import { fileIssue, hasTooManyPixels, headerSize, IMAGE_FILE_TEXT } from '@/shared/lib/image-file';

/** 서버가 상세 이미지와 같은 기준으로 담는다. 이보다 좁으면 따라 그리기에도 흐리다 */
const MIN_WIDTH = 800;
/** 화면에 그릴 가장 긴 변(px). 원본이 더 커도 메모리를 이만큼만 쓴다 */
const DRAWN_SIDE_MAX = 4096;
/** 앞부분으로 읽는 크기(JPEG의 큰 EXIF 뒤 크기 칸까지 닿게) */
const HEAD_BYTES = 256 * 1024;

/** 받을 수 없는 파일이면 까닭, 아니면 null */
export async function traceFileIssue(file: File): Promise<string | null> {
  const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
  const issue = fileIssue({ head, type: file.type, name: file.name, size: file.size });
  if (issue) return issue;
  const size = headerSize(head);
  if (!size) return IMAGE_FILE_TEXT.unreadable;
  if (hasTooManyPixels(size.width, size.height)) return IMAGE_FILE_TEXT.pixels;
  return size.width < MIN_WIDTH ? `밑그림은 가로 ${MIN_WIDTH}px 이상이어야 합니다` : null;
}

export async function decodeTrace(image: Blob): Promise<ImageBitmap> {
  const whole = await createImageBitmap(image);
  const scale = DRAWN_SIDE_MAX / Math.max(whole.width, whole.height);
  if (scale >= 1) return whole;
  const small = await createImageBitmap(whole, { resizeWidth: Math.round(whole.width * scale), resizeHeight: Math.round(whole.height * scale), resizeQuality: 'high' });
  whole.close();
  return small;
}
