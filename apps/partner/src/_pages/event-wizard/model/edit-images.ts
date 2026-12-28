// 등록 정보 고치기의 이미지(ADR-0507 결정 4). 이미 올라간 장수를 뺀 자리를 센다.
import { DETAIL_MAX, type ImageKind } from './images.ts';

/** 더 올릴 수 있는 상세 이미지 장수 */
export function detailSlotsLeft(images: readonly { kind: ImageKind }[]): number {
  return Math.max(0, DETAIL_MAX - images.filter((x) => x.kind === 'DETAIL').length);
}

/** 목록에 보일 가장 작은 파생본(openapi derivatives의 키). url은 파생본 주소의 앞부분이라 그대로는 그림이 아니다 */
export const THUMBNAIL = '320.webp';

/** 크게 볼 때 쓸 가장 넓은 파생본의 주소. 그림이 비공개 자리에 있으면 파생본이 비어 있어 undefined다 */
export function largestDerivative(derivatives: Readonly<Record<string, string>>): string | undefined {
  const widthOf = (key: string) => Number.parseInt(key, 10);
  const [widest] = Object.keys(derivatives)
    .filter((key) => key.endsWith('.webp'))
    .sort((a, b) => widthOf(b) - widthOf(a));
  return widest === undefined ? undefined : derivatives[widest];
}
