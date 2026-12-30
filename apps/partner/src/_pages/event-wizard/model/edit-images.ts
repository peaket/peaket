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

export interface ImageEditProblem {
  text: string;
  /** 서버의 목록이 화면과 다르다. 새로 읽는다 */
  reload: boolean;
}

/** 올라간 이미지의 대체 텍스트·순서 고치기와 지우기 실패 → 화면 문구. 서버의 title·detail 원문은 보이지 않는다 */
export function imageEditProblemOf(e: unknown): ImageEditProblem {
  const { status, type } = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown };
  if (type === 'production-suspended') return { text: '판매가 중지된 공연은 이미지를 고칠 수 없습니다. 파트너 지원에 문의해 주세요', reload: false };
  if (status === 412) return { text: '다른 사람이 먼저 고친 이미지입니다. 새 목록을 불러왔으니 확인한 뒤 다시 고쳐 주세요', reload: true };
  if (status === 404) return { text: '이미 지워진 이미지입니다. 새 목록을 불러왔습니다', reload: true };
  if (status === 401) return { text: '로그인이 끝났습니다. 다시 로그인한 뒤 고쳐 주세요', reload: false };
  if (status === 403) return { text: '이 공연의 이미지를 고칠 권한이 없습니다', reload: false };
  if (status === 400) return { text: '입력한 대체 텍스트를 서버가 받아들이지 않았습니다. 다시 확인해 주세요', reload: false };
  // 답을 잃었으면 이미 고쳐졌을 수 있다
  return { text: '이미지를 고치지 못했습니다. 새 목록을 확인한 뒤 다시 시도해 주세요', reload: true };
}
