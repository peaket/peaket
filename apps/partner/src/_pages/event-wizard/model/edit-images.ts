// 등록 정보 고치기의 이미지(ADR-0507 결정 4). 이미 올라간 장수를 뺀 자리를 센다.
import { DETAIL_MAX, type ImageKind } from './images.ts';

/** 더 올릴 수 있는 상세 이미지 장수 */
export function detailSlotsLeft(images: readonly { kind: ImageKind }[]): number {
  return Math.max(0, DETAIL_MAX - images.filter((x) => x.kind === 'DETAIL').length);
}
