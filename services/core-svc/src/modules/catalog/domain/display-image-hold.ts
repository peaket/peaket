// 도메인 층: 팬에게 보인 뒤 지운 그림의 보관(ADR-0581 결정 5, D25-13, docs/data.md display_image_hold).
import type { ImageObjectStore } from './media-ports.js';
import { derivativeNames, LONG_SIDE_MAX, publicKey } from './production-image.js';

/** 표시 기록이 가리켜 지우면 안 되는 그림인가. 이미지 정리가 공개 파일을 지우기 전에 묻는다 */
export interface DisplayImageHolds {
  held(imageId: string): Promise<boolean>;
  /** 공연 이미지로 등록된 그림인가. 그 그림을 가리키던 상품 사진을 지워도 파일은 공연의 것이다 */
  belongsToProduction(imageId: string): Promise<boolean>;
}
export const DISPLAY_IMAGE_HOLDS = Symbol('DISPLAY_IMAGE_HOLDS');

/** 정비 일이 할 일 하나. expired면 가리키는 판본이 모두 지워졌다 */
export interface DisplayImageHoldWork {
  readonly imageId: string;
  readonly expired: boolean;
}

export interface DisplayImageHoldStore {
  /** 아직 옮기지 않았거나 기한이 지난 그림을 이미지 ID 차례로 준다. after 다음부터 */
  due(after: string | undefined, limit: number): Promise<DisplayImageHoldWork[]>;
  markHidden(imageId: string, at: Date): Promise<void>;
  remove(imageId: string): Promise<void>;
}

/** 공연 그림 하나가 가질 수 있는 공개 키 전부. 작은 원본은 일부만 있다 */
export const displayImageKeys = (imageId: string): string[] => derivativeNames(LONG_SIDE_MAX).map((n) => publicKey(imageId, n));
export const hiddenImageKey = (key: string) => `hidden/${key}`;
const contentTypeOf = (key: string) => (key.endsWith('.avif') ? 'image/avif' : 'image/webp');

/**
 * 그림의 공개 파일을 비공개 자리로 옮긴다. 비공개 사본 → 공개 파일 지우기 → CDN 사본 지우기 차례다(ADR-0582와 같다).
 * 중간에 실패해 다시 불러도 결과가 같다. 돌려주는 값은 비공개 자리에 파일이 하나라도 있는지다
 */
export async function hideDisplayImage(objects: Pick<ImageObjectStore, 'readPublic' | 'putHidden' | 'readHidden' | 'deletePublic'>, invalidatePaths: (paths: string[]) => Promise<unknown>, imageId: string): Promise<boolean> {
  let kept = false;
  const keys = displayImageKeys(imageId);
  for (const key of keys) {
    const bytes = await objects.readPublic(key);
    if (bytes) await objects.putHidden(hiddenImageKey(key), bytes);
    if (bytes || (!kept && (await objects.readHidden(hiddenImageKey(key))))) kept = true;
  }
  for (const key of keys) await objects.deletePublic(key);
  await invalidatePaths([`/production/${imageId}/*`]);
  return kept;
}

/** 비공개 자리의 그림을 같은 공개 주소로 되돌린다. 비공개 사본은 남긴다(다시 내리는 부름과 겹쳐도 파일을 잃지 않게). 그림을 지울 때 함께 지운다 */
export async function showDisplayImage(objects: Pick<ImageObjectStore, 'readPublic' | 'readHidden' | 'putPublic'>, invalidatePaths: (paths: string[]) => Promise<unknown>, imageId: string): Promise<void> {
  let found = false;
  for (const key of displayImageKeys(imageId)) {
    if (await objects.readPublic(key)) {
      found = true;
      continue;
    }
    const bytes = await objects.readHidden(hiddenImageKey(key));
    if (!bytes) continue;
    await objects.putPublic(key, bytes, contentTypeOf(key));
    found = true;
  }
  if (!found) throw new Error('display-image-missing');
  // 내려가 있던 동안의 '없음' 응답이 CDN에 남아 있을 수 있다
  await invalidatePaths([`/production/${imageId}/*`]);
}
