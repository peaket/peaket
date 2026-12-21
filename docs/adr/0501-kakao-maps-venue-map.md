# ADR-0501: 공연 상세 장소 지도는 카카오 지도 JavaScript SDK로 그리고, 못 싣으면 오픈스트리트맵으로 유지한다

- **상태**: 채택(2026-12-17, 소유자 지시). [ADR-0461](0461-fan-web-language-content-and-motion.md) 결정 6의 지도 제공자 부분을 바꾼다.
- **관련**: [docs/frontend.md](../frontend.md) §5.14.1·§5.14.2, [docs/api/openapi.yaml](../api/openapi.yaml) `EventPublicSummary.placeLocation`, `apps/web/src/_pages/event-detail/ui/VenueMap.tsx`, `apps/web/src/_pages/event-detail/model/venue-map.ts`.
- **관련 ID**: FR-015, SCR-002.

## 맥락

- 공연 상세 장소 섹션은 OpenStreetMap 끼워 넣기 화면(iframe)을 두었지만, core-svc가 `placeLocation`을 채우지 않아 지도가 그려지지 않았다.
- 로컬 데모 공연장 주소는 실제 주소가 아니라 지오코딩할 수 없다. 그래서 로컬 데모는 공연장 이름별 고정 좌표를 함께 둔다.
- 소유자는 지도 앱 링크와 별개로 장소 섹션에 카카오 지도 API를 쓴 지도를 표시하라고 정했다.
- 로컬 데모의 공개 JavaScript 키 앱은 카카오 콘솔에서 지도/로컬 서비스가 꺼져 있으면 SDK가 403으로 거절된다. 이 경우에도 위치는 보여야 한다.

## 결정

1. **카카오 지도 JavaScript SDK를 먼저 쓴다.** 장소에 좌표가 있고 공개 키 `NEXT_PUBLIC_KAKAO_JS_KEY`가 있으면 `https://dapi.kakao.com/v2/maps/sdk.js?appkey=…&autoload=false`를 한 번 싣고, `kakao.maps.Map`과 `kakao.maps.Marker`로 공연장을 표시한다. 지도 영역은 `role="region"`과 공연장 이름을 붙인 이름을 가진다.
2. **좌표는 API 값이 먼저다.** `EventPublicSummary.placeLocation`이 있으면 그것을 쓰고, 로컬 데모 공연장 다섯 곳은 이름별 서울 안의 고정 좌표로 보완한다. 좌표가 없는 장소는 지도를 그리지 않는다.
3. **SDK를 싣지 못하면 오픈스트리트맵으로 위치를 유지한다.** 키가 없거나, 카카오 콘솔에서 지도 서비스가 꺼져 있거나, 8초 안에 SDK가 준비되지 않으면 기존 `mapEmbedUrl`의 오픈스트리트맵 삽입 지도를 보인다. 지도 앱 링크(카카오맵·네이버 지도·Google 지도)와 주소 복사는 그대로 둔다.
4. **CSP는 공연 상세에만 지도 출처를 더한다.** `map` 변형은 `script-src`에 `https://dapi.kakao.com`, `style-src`·`img-src`에 `https://*.kakaocdn.net`·`https://*.daumcdn.net`, `connect-src`에 `https://dapi.kakao.com`·`https://*.kakaocdn.net`·`https://*.daumcdn.net`, 대체 지도를 위해 `frame-src`에 `https://www.openstreetmap.org`를 더한다.
5. **카카오 콘솔 설정은 운영자 몫이다.** 같은 JavaScript 키의 앱에서 지도/로컬 서비스를 켜고 웹 도메인(`https://www.peaket.example:18441`)을 등록해야 실제 카카오 지도가 뜬다. 로컬 데모 안내(`tools/local/README.md`)에 적는다.

## 버린 안

- **오픈스트리트맵만 유지한다**: 소유자가 카카오 지도 API를 지명했다.
- **카카오 지도만 쓰고 실패하면 지도를 뺀다**: 키 서비스가 꺼져 있거나 네트워크가 막힐 때 위치 안내가 사라진다.
- **지도 앱 링크만 둔다**: 소유자가 지도 렌더링을 별도로 요구했다.

## 결과

- 카카오 지도 서비스가 켜지면 지도·표식이 카카오 지도 SDK로 그려지고, 꺼져 있거나 키가 없으면 오픈스트리트맵으로 위치가 유지된다.
- 카카오 지도 SDK는 버전 고정 주소가 아니어서 SRI를 걸지 않는다. 지도를 싣는 화면은 공연 상세 하나로 한정한다.
- 로컬 데모의 가짜 주소는 이름별 고정 좌표로만 표시되므로 실제 공연장 위치와 다르다. 운영에서 정확한 위치를 보이려면 core-svc가 `placeLocation`을 채워야 한다.
