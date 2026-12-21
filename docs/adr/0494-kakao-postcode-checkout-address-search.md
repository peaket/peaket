# ADR-0494: 굿즈 배송지 주소 찾기는 카카오 우편번호 검색 서비스를 누를 때만 싣는다

- **상태**: 채택(2026-12-19, 소유자 지시).
- **관련**: [docs/frontend.md](../frontend.md) §5.14.1·§5.14.2, [docs/design/d5-screen-blueprint.md](../design/d5-screen-blueprint.md) SCR-015, [docs/security/asvs/frontend.md](../security/asvs/frontend.md) 3.6.1, `apps/web/src/_pages/shop-checkout/model/postcode.ts`, `apps/web/src/_pages/shop-checkout/ui/ShopCheckoutLive.tsx`, `packages/config/headers/security-headers.mjs`.
- **관련 ID**: FR-014, FR-015, SCR-015.

## 맥락

- 굿즈 택배 주문서의 우편번호·주소 칸은 사용자가 직접 입력할 수 있었지만, 정확한 5자리 우편번호와 도로명·지번 주소를 찾게 하는 검색 도구가 없었다.
- 소유자가 Kakao Postcode Service User Guide의 연동을 요청했다. 이 서비스는 카카오 지도 JavaScript 키와 달리 별도 키가 없고, 통합 로딩 스크립트 `https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js`를 싣고 `new kakao.Postcode({ oncomplete }).open()`을 부르는 방식이다(2026-12-19 공식 가이드 확인).
- 이 스크립트는 판 번호가 고정되지 않은 주소라 SRI를 걸 수 없고, 팝업 검색 화면이 `https://postcode.map.kakao.com` 프레임을 연다.

## 결정

1. **굿즈 주문서에 [주소 찾기]를 두고, 누른 순간에만 카카오 우편번호 검색 스크립트를 한 번 싣는다.** 로딩에 실패하면 오류를 보여 주고 기존 우편번호·주소 직접 입력 칸을 그대로 남겨 사용자가 계속 주문할 수 있게 한다.
2. **검색 결과는 공식 안내의 의미 그대로 옮긴다.** 사용자가 고른 주소 유형이 지번(`J`)이면 `jibunAddress`, 그 밖에는 `roadAddress`를 기본 주소로 쓰고(`address`를 대체값으로 둠), `zonecode`를 우편번호에 넣는다. 상세 주소 칸으로 초점을 옮기고, 기존 값이 비어 있을 때만 덮는다.
3. **팝업은 `popupKey: 'peaket-postcode'`로 하나만 연다.** 검색 팝업이 여러 개 쌓이지 않게 하고, 선택이 끝나면 사용자가 고른 주소가 배송지 칸에 들어간다.
4. **CSP 변형 `kakaoPostcode`를 만든다.** 굿즈 주문·결제 화면(`/shop/checkout`과 로케일 접두 화면)의 `script-src`에 `https://t1.kakaocdn.net`, `frame-src`에 `https://postcode.map.kakao.com`을 더한다. 공연 상세의 카카오톡 공유·지도 변형과 따로 이름을 둬 다른 화면으로 새지 않게 한다.
5. **카카오 키 설정은 없다.** 카카오 지도와 달리 우편번호 검색은 키가 필요 없고, 카카오가 참조 도메인과 검색 기록만 남긴다고 안내한다. 주소 입력 값은 우리 화면에서 카카오로 보내지 않고 검색어는 사용자가 카카오 검색 창에 입력한다.

## 버린 안

- **공식 스크립트를 주문서 첫 화면에서 미리 싣는다**: 우편번호를 쓰지 않는 픽업 주문과 주소를 직접 입력하는 사용자에게도 외부 스크립트 요청이 생긴다.
- **직접 도로명주소 API를 연동한다**: 행정안전부 승인 키와 팝업 UI를 따로 만들어야 해 소유자가 요청한 Kakao Postcode Service User Guide의 범위를 벗어난다.
- **검색을 못 받으면 주소 칸을 잠근다**: 외부 서비스 장애가 주문 완료를 막지 않도록 수동 입력을 남긴다.

## 결과

- 굿즈 주문서에서 [주소 찾기]를 누르면 공식 우편번호 팝업에서 정확한 우편번호와 주소를 골라 넣을 수 있다.
- 카카오 우편번호 SDK는 버전 없는 주소라 SRI를 걸지 않는다. 외부 스크립트 결정 표(docs/frontend.md §5.14.2)에 싣는 화면·실패 대체 동작과 함께 남긴다.
- 카카오 화면 장애·차단·오프라인에서도 우편번호와 주소를 직접 입력해 주문할 수 있다.
