// 공연장 지도 주소·좌표·링크(ADR-0461). 순수 함수만 둔다.

export interface VenueLocation {
  latitude: number;
  longitude: number;
}

/** 로컬 데모 공연장의 가짜 주소는 지오코딩할 수 없어 이름별로 서울 안의 실제 좌표를 둔다. 운영은 API의 placeLocation을 쓴다 */
const DEMO_VENUE_LOCATIONS: Readonly<Record<string, VenueLocation>> = Object.freeze({
  '피켓 아레나': { latitude: 37.5187, longitude: 127.0734 },
  '피켓 야외무대': { latitude: 37.5486, longitude: 127.0744 },
  '피켓 소극장': { latitude: 37.5821, longitude: 127.0032 },
  '피켓 홀': { latitude: 37.5112, longitude: 127.059 },
  '피켓 스튜디오': { latitude: 37.5563, longitude: 126.9236 },
});

/** 장소 좌표: API가 준 값이 먼저이고, 로컬 데모 공연장은 이름으로 찾는다 */
export function venueLocationOf(place: { name: string; location?: VenueLocation }): VenueLocation | undefined {
  return place.location ?? DEMO_VENUE_LOCATIONS[place.name];
}

/** 카카오 지도 JavaScript SDK 주소(지도 서비스가 켜진 JavaScript 키 필요, autoload=false로 kakao.maps.load를 직접 부른다) */
export function kakaoMapScriptUrl(key: string): string {
  const q = new URLSearchParams({ appkey: key, autoload: 'false' });
  return `https://dapi.kakao.com/v2/maps/sdk.js?${q}`;
}

/** 지도에 담을 범위의 절반(도). 걸어서 갈 만한 둘레(위아래 약 440m) [가정] */
const HALF_LAT = 0.004;
const HALF_LNG = 0.0075;
const fixed = (n: number) => n.toFixed(5);

/** 오픈스트리트맵 삽입 화면 주소: 공연장이 가운데 오고 표식이 찍힌다 */
export function mapEmbedUrl({ latitude, longitude }: { latitude: number; longitude: number }): string {
  const box = [longitude - HALF_LNG, latitude - HALF_LAT, longitude + HALF_LNG, latitude + HALF_LAT].map(fixed).join(',');
  const q = new URLSearchParams({ bbox: box, layer: 'mapnik', marker: `${fixed(latitude)},${fixed(longitude)}` });
  return `https://www.openstreetmap.org/export/embed.html?${q}`;
}

/** 지도 앱에서 여는 링크. 좌표가 없어도 주소로 찾는다 */
export function mapAppLinks(name: string, address: string): { label: string; href: string }[] {
  const q = encodeURIComponent(address);
  return [
    { label: '카카오맵', href: `https://map.kakao.com/link/search/${q}` },
    { label: '네이버 지도', href: `https://map.naver.com/p/search/${q}` },
    { label: 'Google 지도', href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${address} ${name}`)}` },
  ];
}
