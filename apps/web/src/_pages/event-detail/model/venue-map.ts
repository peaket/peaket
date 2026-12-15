// 공연장 지도 주소(ADR-0461). 순수 함수만 둔다.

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
