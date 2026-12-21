// 로컬 demo 공연장 대표 이미지. 이름이 표에 없으면 화면이 이니셜 원을 그린다.
// 파일은 `apps/web/public/demo/venues/*.webp`(tools/local/demo-asset-derivatives.mjs가 만든다).
export const VENUE_IMAGE_BY_NAME: Record<string, string> = {
  '피켓 아레나': '/demo/venues/arena.webp',
  '피켓 야외무대': '/demo/venues/outdoor.webp',
  '피켓 소극장': '/demo/venues/theater.webp',
  '피켓 홀': '/demo/venues/hall.webp',
};

export function venueImageOf(name: string): string | undefined {
  return VENUE_IMAGE_BY_NAME[name];
}
