import type { HomeFeed } from '@peaket/api-client/model';

/** 공연장 필터에 보일 공연장 */
export interface PlaceInfo {
  id: string;
  name: string;
  initial: string;
  imageUrl?: string;
}

/** 홈 피드의 공연장 줄에서 ID와 이름이 있는 것만 */
export const placesOf = ({ places }: Pick<HomeFeed, 'places'>): PlaceInfo[] =>
  (places ?? []).flatMap(({ placeId, name, initial, imageUrl }) =>
    placeId && name ? [{ id: placeId, name, initial: initial || Array.from(name.trim())[0] || '', ...(imageUrl ? { imageUrl } : {}) }] : [],
  );
