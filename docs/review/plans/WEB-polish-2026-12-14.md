# 작업 계획: WEB-polish-2026-12-14 — 소비자 웹을 세 언어로 열고, 지도·공유·움직임과 시연 자료를 더한다

- **묶음**: WEB-polish-2026-12-14(NFR-024, FR-015, FR-019, FR-053, FE-T19, ADR-0461). B등급 코드 묶음이다. `Batch-Grade`는 달지 않는다.
- **차례**: 정방향이다(`Batch-Order: impl-first`). 소유자가 화면을 직접 보며 22가지를 한 번에 요청해(2026-12-14) 구현 담당이 화면을 먼저 만들고 고친 뒤 시험을 붙였다. 그래서 시험 먼저(ADR-0372)가 아니고, 시험은 구현을 보고 썼다. **시험 초안은 구현 담당(`fan-web-polish`)이 썼고, 시험 담당(`web-polish-test`)이 하나씩 읽고 고쳐 맡는다.** 그 뒤 다른 담당(`web-polish-review`)이 시험과 구현을 함께 리뷰한다. 계획은 구현 담당의 초안을 계획 담당(`web-polish-plan`)이 실제 변경과 대조해 고쳐 맡았다.
- **바탕**: `develop` `7ae5f5638`. 구현은 `58f1d28e2` 위에서 했고 이 바탕으로 옮겼다(구현 담당의 보고: 겹친 파일 9개. 게이트웨이 라우트 다섯은 생성기로 다시 만들고, 웹 넷은 양쪽을 모두 살렸다).
- **정본**: `docs/frontend.md` §5.8(첫 JS 예산)·§5.12(다국어)·§5.14.1(CSP '+' 줄), `docs/design/d5-screen-blueprint.md` §3.1·§5.1·§5.2·§5.15·§5.19·§5.33·§5.36, `docs/api/openapi.yaml`(`HomeFeed`·`EventPublicSummary`의 선택 칸), `docs/planning/02-requirements.md` NFR-024, ADR-0461, ADR-0060 결정 3·11.
- **말 풀이**: '문구집'은 한국어 원문을 열쇠로 영어·일본어·중국어 번역을 담은 JSON 파일이다. '로케일 접두'는 `/en`·`/ja`·`/zh`처럼 언어를 밝히는 주소 앞머리다. '첫 JS'는 첫 화면 HTML이 바로 싣는 자바스크립트의 gzip 합이다. 'CSP 변형'은 화면마다 브라우저가 더 받아도 되는 출처 묶음이다(CSP는 '이 화면이 어디서 스크립트·틀을 받아도 되는지'를 정한 보안 머리). '가짜 API'는 서버 없이 화면을 띄우려고 서버 응답을 흉내 내는 `apps/web/scripts/mock-api.mjs`이고, '시연 모드'는 그 위에 시연 자료를 얹어 띄우는 `pnpm --filter @peaket/web demo`다.

## 목표와 비목표

1. 팬 화면 모두에 세 언어 주소가 있고, 언어를 바꿔도 404가 나지 않으며, 화면 전체가 그 언어로 보인다.
2. 처음 온 사람은 접속 위치에 맞는 언어로 열리고, 고른 언어를 기억한다.
3. 소유자가 시연 모드에서 직접 눌러 볼 수 있게 공연 34개·공연장 8곳·굿즈 22개·후기·알림 24개와 그 그림을 가짜 API에 넣는다.
4. 소유자가 짚은 화면 결함(모달 정렬, 입력칸 초점, 딤 위로 뜨는 탭, 메뉴 강조, 404의 머리·바닥)을 고치고 움직임을 더한다.
5. 첫 JS 예산과 기준선을 올리지 않는다.

비목표:

- 원어민 번역 검토(출시 전 점검 목록, §5.12). 대기실 앱·좌석 선택·결제 진행 화면의 번역(ADR-0461 '남는 한계').
- core-svc가 공연장 사진·좌표를 저장하는 일. 계약에 선택 칸만 열고 값은 가짜 API만 낸다.
- 카카오 개발자 콘솔 등록과 실제 키 넣기, 카카오·네이버·구글 콘솔에 돌아올 주소 등록(소유자 몫).
- 소셜 로그인·휴대폰 본인확인의 실제 연동 확인. 이 묶음은 확인할 **길**만 만들었다(아래 표). 스테이징에서의 시험은 하지 않았다.
- 공유 '링크 복사하기'에 외부 라이브러리를 쓰는 일. 소유자는 `navigator.share`가 없으면 외부 라이브러리로라도 받치라고 했지만, ADR-0461 결정 7에 따라 브라우저 기본 기능(클립보드, 안 되면 숨긴 글상자 복사)으로 받쳤다. 라이브러리는 더하지 않았다.

## 소유자 요청과 대응

자리는 따로 적지 않으면 `apps/web/src/` 아래다.

| # | 요청 | 한 일 | 자리 |
| --- | --- | --- | --- |
| 1 | 공연 이미지가 안 뜬다 | 시연 자료의 포스터·상세·배너 그림을 실제 파일(webp)로 만들고 가짜 API가 낸다 | `apps/web/scripts/mock-api/demo-catalog.mjs`·`demo.mjs`, `apps/web/scripts/mock-api/assets/` |
| 2 | 상세 이미지를 만들어 달라 | 공연 정보를 HTML로 짜 브라우저로 찍어 상세 그림을 만든다(포스터·배너·공연장·굿즈 그림도 같은 스크립트) | `tools/local/demo-assets/build.mjs`·`goods.mjs` |
| 3 | 상세 탭을 누르면 동적으로 이동 | 탭 이동을 부드러운 스크롤로(움직임 줄이기 설정이면 바로) | `_pages/event-detail/ui/DetailClient.tsx` |
| 4 | 공연마다 후기 자료 | 공연마다 후기 6~14개와 후기 쓰기(메모리 저장) | `apps/web/scripts/mock-api/demo-reviews.mjs`·`demo-review-store.mjs` |
| 5 | 이 공연장의 다른 공연 | 장소 칸 아래에 같은 공연장의 다른 공연을 잇는다 | `_pages/event-detail/ui/VenueOthers.tsx` |
| 6 | 장소에 지도 | 좌표가 있으면 OpenStreetMap 끼워 넣기 지도. 카카오맵·네이버 지도·Google 지도 링크와 [주소 복사]는 주소만 있으면 늘 둔다 | `_pages/event-detail/ui/VenueSection.tsx`, `model/venue-map.ts`, CSP 변형 `map` |
| 7 | 소셜 로그인이 되는지 시험하고 싶다(무엇이 되나, 스테이징은 안 되나) | 답과 길만. 시연 모드의 로그인은 모의 제공자를 거친다. `apps/web/.env.social.local`(본보기 `apps/web/social.env.example`)에 카카오·네이버·구글 키를 적으면 적은 곳만 실제 제공자로 간다. 실제로 로그인해 본 확인은 없다 | `apps/web/scripts/demo.mjs`, `apps/web/social.env.example`, `apps/README.md` |
| 8 | 하이브리드 정렬 문구 | 소유자 문구로 바꾸고 오픈 전·오픈 후를 두 줄로 나눈다. 띄어쓰기를 맞추고 'peaketpass'는 서비스 이름 'PEAKET'으로 적었다 | `_pages/event-detail/model/content.ts`(`SORT_NOTICE`·`sortNoticeText`), `EventDetailPage.tsx` |
| 9 | 모달 전수 점검, 정렬·토큰 | ds의 모달 틀 셋(`Dialog`·`ModalFrame`·`WebShellModal`)이 같은 층·나가는 움직임·스크롤 잠금을 쓰고, 화면 모달(본인확인·오픈 알림·장바구니·굿즈 장바구니 등)의 머리·본문·바닥 간격과 정렬을 토큰에 맞춘다 | `packages/ds/src/components/Dialog/`·`ReportDialog/ModalFrame.tsx`·`WebShell/WebShellModal.tsx`, `packages/ds/src/lib/scroll-lock.ts`, 각 화면 파일 |
| 10 | 입력·고르기 칸의 초점과 누르는 자리 | `.input-group` 안의 입력·고르기를 상자 끝까지 늘려 어디를 눌러도 열리고, 초점 테두리를 상자 전체에 그린다 | `packages/ds/src/styles/ds.css`, 고르기 칸을 `.input-group`으로 감싼 화면(부가 상품·후기 신고 등) |
| 11 | 셔플 검증이 팬에게 의미가 있나, 쉽게, 재현 규격 문서 연결 | 답하고 고쳤다. 결론과 쉬운 말 네 걸음을 앞에, 시드·머클 루트 같은 값은 접힌 '전문가용 공개 기록'에. 재현 규격·알고리즘 설명과 직접 섞어 보는 체험은 새 화면 `/help/shuffle`이고 검증 화면이 그리로 잇는다. 값과 판정 규칙은 바꾸지 않았다 | `_pages/shuffle-proof/`, `apps/web/app/(cached)/help/shuffle/page.tsx` |
| 12 | 찜 버튼 움직임 | 하트가 튀는 움직임과, 토스트가 화면 아래 밖에서 올라와 다시 밖으로 내려가는 움직임 | `features/like-production/LikeToggle.tsx`, `shared/ui/toast.tsx`, `_app/styles/globals.css` |
| 13 | 공유 모달(카카오톡·문자·링크 복사) | 모달에서 셋 중 하나를 고른다. 문자는 휴대폰(사용자 에이전트로 판단)에서만 보인다. 링크 복사는 `navigator.share`가 있으면 기기 공유 창, 없으면 주소 복사. 카카오톡은 키(`NEXT_PUBLIC_KAKAO_JS_KEY`)가 있을 때만 SDK를 받고, 없으면 주소를 복사하고 알린다 | `features/copy-share/`(`CopyShare.tsx`·`share.ts`·`kakao.ts`), CSP 변형 `kakaoShare` |
| 14 | 본인확인 실패 뒤 탭이 딤 위에 뜬다 | 모달을 문서 맨 위 층(`ModalLayer`)에 그린다 | `packages/ds/src/lib/modal-layer.tsx`, `features/identity-verify/ui/VerifyFlow.tsx` |
| 15 | 휴대폰 본인확인을 직접 해 보고 싶다 | 답과 길만. 시연 모드에서 모의 본인확인기관 창이 뜨고 [본인확인 완료]·[취소]·[실패]·[기관 장애] 넷을 고를 수 있다. 실제 본인확인기관 연동은 하지 않았다 | `apps/README.md` '한 명령으로 시연하기' |
| 16 | 오픈 예정 메뉴 강조 | 오픈 예정 목록은 검색 화면(`/search?status=UPCOMING`)이라, 주소의 `status`를 읽어 주 메뉴의 '오픈 예정'을 켠다 | `widgets/app-shell/AppShell.tsx` |
| 17 | 굿즈 스토어가 범위였나, 설계, 자료 | 답: 범위다(FR-015 Should, 화면 SCR-015, d5 §5.15). 시연 자료로 굿즈 22개(티켓 보유자 전용·일반, 남은 수량이 없으면 품절)와 그림을 넣고, 내 티켓 목록을 읽어 보유자 전용 상품을 가른다 | `apps/web/scripts/mock-api/demo-shop.mjs`, `features/held-tickets/`, `_pages/shop/ui/ShopCatalogLive.tsx`, `_pages/shop-product/` |
| 18 | 상단 홍보 배너 넘기기 | 배너 넘기기(5초 자동, 일시정지, 이전·다음, 끌어 넘기기, 데스크톱 양옆 미리보기) | `_pages/home/ui/BannerCarousel.tsx`, `model/carousel.ts` |
| 19 | 화면 전체에 움직임 | ds의 시간·가속 토큰 안에서 나타남·사라짐·펼침·떠오름, 움직임 줄이기면 끈다. 외부 UI 라이브러리는 쓰지 않았다 | `packages/ds/src/styles/ds.css`, `packages/ds/src/lib/exit-ghost.ts`, `_app/styles/globals.css` |
| 20 | 알림 탭 이름·차례, 읽음 자료 | 탭을 [새로운 알림]·[전체] 차례로, 첫 화면은 새로운 알림. 새 알림은 바탕색·굵은 제목·'새 알림' 배지, 읽은 알림은 흰 바탕·보통 굵기. 알림 24개(새 9·읽음 15) | `_pages/notifications/ui/`, `apps/web/scripts/mock-api/demo-notifications.mjs` |
| 21 | 굿즈 안내 문구를 툴팁으로, 상품 자료 | 제목 옆 정보 아이콘에 올리거나 초점을 두면 말풍선. 자료는 17번 | `_pages/shop/ui/ShopCatalog.tsx` |
| 22 | 오픈 예정 인기 공연 카드가 작다 | 이 줄은 검색 결과가 0건일 때의 추천 줄이다. 검색 결과 카드와 같은 부품·칸을 쓰게 바꿨다 | `_pages/search/ui/SearchResults.tsx`(`MoreCards`) |
| 23 | 다국어(위치별 첫 언어, 언어 바꾸면 404, 실제 번역) | 위 목표 1·2(ADR-0461 결정 1~5) | `shared/i18n/`, `apps/web/proxy.ts`, `apps/web/app/(cached-intl)`·`(request-intl)`, `apps/web/scripts/locale-routes.mjs`·`l10n-phrases.mjs` |
| 24 | 404에 머리·바닥 없음 | 없는 화면은 셸 없이 카드만 가운데에 그린다 | `_app/layouts/GlobalNotFoundDocument.tsx`, `_pages/system-notice/ui/NotFoundScreen.tsx` |
| 25 | 연관 검색어 시험 자료 | 공연·아티스트·공연장·굿즈 자료를 늘리고 자동완성·영타 변환·초성·다른 이름 검색을 가짜 API에 둔다 | `apps/web/scripts/mock-api/demo-catalog.mjs`·`demo-search.mjs` |
| 26 | 공연장 사진, 굿즈 스토어 배너 그림 | 무료 공개(CC0) 사진 42장(출처·작가·허락은 `photos.json`)으로 공연장 그림 8장과 굿즈 띠 배경을 만든다. 홈의 공연장 줄은 사진 카드로, 굿즈 띠는 배경 그림 위 HTML 글자로 바꿨다 | `tools/local/demo-assets/photos/`·`photos.json`, `apps/web/public/shop/band.webp`, `_pages/home/ui/HomePage.tsx` |

소유자 원문은 요청이 22가지였고, 위 표는 질문과 구현을 나눠 26줄로 적었다(7·11·15·17은 질문이 들어 있다).

## 설계

ADR-0461을 따른다. 고를 것이 남은 자리만 적는다.

- **번역 방식**: 화면 코드는 한국어를 그대로 두고 JSX 런타임(`jsxImportSource: peaket-l10n`)이 한국어가 든 요소만 바꿔 그린다. 한국어 화면에서는 바꿔 넣지 않는다.
- **언어 쿠키**: `__Host-peaket_locale`. ASVS 3.3.1(`Secure`이고 `__Host-` 또는 `__Secure-` 앞머리)을 지키려고 이름 앞머리를 붙였다. 언어 화면은 `document.cookie`, 접두 없는 화면은 `proxy.ts`가 적는다. 화면이 읽어야 해서 `HttpOnly`는 달지 않는다.
- **CSP**: 공연 상세에만 변형 `map`(`frame-src https://www.openstreetmap.org`)과 `kakaoShare`(`script-src https://t1.kakaocdn.net`, `form-action https://sharer.kakao.com`)를 더한다. 값은 `packages/config/headers/security-headers.mjs` 한 곳, 정본 글 상자 '+' 줄 둘. ADR-0461 결정 6은 `map`만 적고, `kakaoShare`는 결정 7(카카오 SDK)에서 나온다.
- **카카오 SDK**: 판을 고정한 주소에 `integrity`(sha384)를 달아 누른 순간에만 싣는다. 키가 없으면 싣지 않고 주소를 복사한다. 그래서 키 없는 시연에서는 카카오톡 공유 창이 열리지 않는다.
- **로케일 경로 파일**: `scripts/locale-routes.mjs --write`가 만든다(손으로 고치지 않는다). 옛 `app/(cached)/[locale]/events/[id]`·`app/(request)/[locale]/login`은 지우고 생성 경로로 옮겼다.
- **시연 자료**: `pnpm --filter @peaket/web demo`일 때만 시연 자료와 그 번역(`peaket-content-phrases`)을 싣는다. 운영 빌드는 빈 조각(`shared/i18n/content/absent.ts`)이다. 저장은 메모리뿐이라 다시 띄우면 처음으로 돌아간다.

## 손댈 파일(구현)

`apps/web`(화면·경로·가짜 API·시연 스크립트·`social.env.example`), `packages/ds`(모달 층·틀·셸·메뉴 시트·스크롤 잠금·스타일), `packages/config`(CSP 변형, 웹 층 경계 규칙과 기준선), `docs/api/openapi.yaml`과 생성물(`packages/contracts`·`packages/api-client`, 생성기로), `deploy/gateways/*.routes.yaml`(생성기로), `tools/local/demo-assets`(시연 사진과 만드는 스크립트), `tools/web-checks/budgets/routes.mjs`(경로 원천), `.claude/launch.json`·`apps/README.md`(시연 서버).

문서(구현 담당이 고쳤다): ADR-0461(새), ADR-0060, `docs/frontend.md`, `docs/design/d1-brief.md`·`d3-screens.md`·`d5-screen-blueprint.md`, `docs/planning/02-requirements.md`·`04-ia-flows-screens.md`, `docs/features/notify.md`, `docs/00-summary.md`, `docs/security/asvs/frontend.md` 3.3.1·3.6.1.

## 시험

시험 초안은 구현 담당이 썼고, 시험 담당이 줄마다 읽고 고쳐 맡았다. 시험 담당이 새로 더하거나 세게 한 것은 줄에 적었다.

| 시험 | 파일 | 단언 |
| --- | --- | --- |
| `FE-T19 L10N-PHRASE ①~③` | `apps/web/scripts/l10n-phrases.test.mjs`(새) | 화면 코드의 한국어 문구가 세 언어 문구집에 모두 있고 자리 표시가 같다. 번역문에 한글이 없다. 화면에서 사라진 문구가 문구집에 남지 않는다 |
| `NFR-024 ROUTE ①` | `apps/web/scripts/locale-routes.test.mjs`(새) | 로케일 경로 파일이 생성기가 만든 그대로다 |
| `NFR-024 L10N ①~⑧·⑩` | `apps/web/src/shared/i18n/locale-choice.test.mjs`(새) | 첫 언어 고르기 차례, 나라를 모를 때, 쿠키·쿼리 우선, 브라우저 첫 언어가 한국어, 언어 바꾸기 링크, 로봇은 옮기지 않음. ⑨는 없다(번호가 비었다) |
| `NFR-024 PHRASE ①~⑩` | `apps/web/src/shared/i18n/phrase.test.mjs`(새) | 숫자·이름·날짜 자리 옮기기, 요소가 낀 글의 어순, 모르는 글은 그대로 |
| `[ASVS v5.0.0-3.3.1] NFR-024 L10N-COOKIE ①~③` | `apps/web/src/shared/i18n/locale-cookie.test.mjs`(새, 시험 담당) | ① `proxy.ts`가 다는 언어 쿠키가 `__Host-` 이름·`Secure`·`Path=/`·`SameSite=Lax`·180일이고 `Domain`이 없으며, 307 응답은 `private, no-store`다 ② 나라를 보고 옮길 때는 쿠키를 달지 않는다 ③ 언어 화면이 `document.cookie`로 적는 쿠키(`provider.tsx`)도 같은 속성이다 |
| `NFR-024 ROUTE-NORM ①` | `apps/web/src/_app/routing/route-normalize.test.mjs` | 로케일 접두 화면도 같은 표로 정규화하고 접두를 지킨다(시험 담당이 이름에 번호를 달았다) |
| `[ASVS v5.0.0-3.4.3] NFR-024 MAP-CSP ①` | `apps/web/src/_app/security/page-headers.test.mjs` | 지도·카카오 출처는 `/events/[id]`·`/[locale]/events/[id]`에만, 그 지시어(`frame-src`·`script-src`·`form-action`)에만 붙는다 |
| `SHARE-KAKAO ①~④` | `apps/web/src/features/copy-share/kakao.test.mjs`(새, 시험 담당) | ① 키가 없으면 카카오 공유를 쓰지 않는다 ② 누를 때만 판을 고정한 주소에 `integrity`·`crossorigin`을 달아 한 번 받는다 ③ 받기에 실패하면 떼어 내고 다음에 다시 받는다 ④ `CopyShare`의 `toKakao`는 키 확인 안에서만 부르고, 실패하면 주소를 복사한다 |
| `VENUE-MAP ①~③` | `apps/web/src/_pages/event-detail/model/venue-map.test.mjs`(새) | 지도 주소, 링크 이스케이프, 좌표가 없거나 틀리면 지도 없음 |
| `HOME-CAROUSEL ①~③` | `apps/web/src/_pages/home/model/carousel.test.mjs`(새) | 넘기기 방향과 끝에서 처음으로 |
| `SHARE ①~⑥` | `apps/web/src/features/copy-share/share.test.mjs`(새) | 쿼리·해시 빼기, 문자는 휴대폰만, 문자 본문 이스케이프, `navigator.share` 있으면 그것, 없으면 복사, 닫으면 조용히 |
| `DEMO-API ①~⑳` | `apps/web/scripts/mock-api/demo.test.mjs`(새) | 시연 자료가 계약 Zod를 지난다(홈·상세·굿즈). 한밤중·해 바뀌는 날에도 오픈 시각이 맞다. 검색·자동완성, 후기(공연마다 6~14개, 쓰기), 굿즈 22개와 주문, 알림 24개(새 9·읽음 15), 로그인 뒤 화면, 판매 상태, 예매 흐름, 자동 배정, 그림 파일, 상태 바꾸기. ⑱은 시험 담당이 세게 했다(파일이 없으면 자리 그림으로 통과하던 갈래를 뺐다). ⑳(시험 담당이 더함)은 그림 주소 104개가 모두 실제 WebP 바이트를 낸다 |
| CSP 변형 | `apps/web/src/_app/security/page-headers.test.mjs`, `packages/config/headers/headers.test.mjs` | 공연 상세 변형 `map`·`kakaoShare`, 정본 글 상자와 값이 같다 |
| 화면 시험 고침 | `_pages/notifications/model/inbox.test.mjs`, `_pages/shop/ui/live-wiring.test.mjs`, `shared/i18n/integration.test.mjs`, `packages/config/eslint/web-boundaries.test.mjs`, `tools/web-checks/budgets/routes.test.mjs` | 탭 이름('새로운 알림')·'새 알림'과 '읽은 알림' 글자, 굿즈 잇기, 생성 경로의 로케일 화면, 새 층 경계, 경로 원천의 화면 수(48 → 47: 옛 로케일 둘을 빼고 `/help/shuffle`을 더함) |
| 홈 배너 대비 | `tools/web-checks/csp/theme.spec.mjs`(FE-T35) | 배너 막을 그라데이션으로 바꿔 고르는 자리만 고친다. 흰 글자 단언은 그대로 |
| `[ASVS v5.0.0-3.7.2] NFR-024 L10N ⑪` | `apps/web/src/shared/i18n/locale-choice.test.mjs`(리뷰 RV-01) | `//host`·`/\host`·제어 문자·`%5c` 경로에 `?lang=ko`·쿠키·나라 갈래를 주어도 다른 출처로 옮기지 않는다 |
| `FR-003 SORT-HYBRID ①②` | `apps/web/src/_pages/event-detail/model/sort-notice.test.mjs`(새, 리뷰 RV-06) | 공연 상세 하이브리드 문구가 소유자 원문과 같고 옛 문구가 없다 |
| `NFR-024 L10N-STATIC ①②` | `apps/web/src/shared/i18n/locale-static.test.mjs`(새, 검증에서 찾은 결함) | proxy를 지나는 `public/` 파일은 로케일 404로 고쳐 쓰지 않고, 모르는 언어 꼴(`/fr/shop`)은 계속 404다 |

**자동 시험이 없는 요청**: 3(부드러운 스크롤), 8(하이브리드 문구), 9(모달 정렬), 10(입력칸 초점·누르는 자리), 12(찜 움직임), 14(딤 층), 16(메뉴 강조), 18의 조작(5초·끌기), 19(움직임), 21(툴팁), 22(카드 크기), 24(404 셸 없음), 26(그림 배치). 시험 담당은 이 가운데 단위 시험으로 볼 만한 것(16의 강조 규칙, 24의 셸 없음, 8의 문구)을 더할지 정하고, 나머지는 브라우저 확인에 남긴다.

## 구현 뒤 확인

1. `pnpm exec turbo run typecheck` (web·ds·config·partner), `pnpm lint`, `pnpm --filter @peaket/web test`, `pnpm --filter @peaket/ds test`, `pnpm --filter @peaket/config test`, `contracts`·`api-client` `gen:check`·`test`, `node tools/ci/gateway-routes.mjs`, `node apps/web/scripts/l10n-phrases.mjs --check`, `node --test "tools/ci/*.test.mjs"`, 문서 점검(`python tools/doc-check/check_all.py`).
2. 운영 빌드로 `playwright.budgets.config.mjs --project=js --project=isr --project=seo`(웹 화면), `playwright.csp.config.mjs`, `playwright.reflow.config.mjs`(세 엔진).
3. 첫 JS가 어느 경로든 한도를 넘으면 예산을 올리지 말고 멈춘다.

**결과(2026-12-15, 감독, `develop` 7ae5f5638 위)**: 타입 검사 14개 작업 통과, `pnpm lint` 통과, 웹 단위 1,571·ds 75·config 223·CI 도구 1,587 통과, `contracts` `gen:check` 같음, 문서 점검 오류 0. 운영 빌드 첫 JS(gzip, kB): `/` 165.2(한도 175.8)·`/en` 165.6·`/events/<id>` 187.9(203.3)·`/en/events/<id>` 188.3·좌석 182.9(200)·결제 171.4(180)·`/my/tickets` 164.2(166)·`/en/my/tickets` 164.6·`/search` 168.8(200)·`/login` 159.8(200). 예산과 기준선은 올리지 않았다. `isr`·`seo` 3개, CSP 세 엔진 106개 통과(처음 배너 대비 3개 실패 → 고르는 자리 고침 뒤 통과). reflow 세 엔진 929 통과·6 실패: 월렛 워커·웹 푸시 6개가 `public/sale-paused.html`의 로케일 404 때문에 워커 설치에 실패했다 → `L10N-STATIC` 재현 뒤 고침, 다시 돌려 그 두 파일 10개 통과(8개는 엔진 한정이라 건너뜀).

## 되돌리기

- 첫 언어 자동 이동만 끄기: `proxy.ts`의 `localeRedirect` 한 곳(ADR-0461 '되돌릴 조건').
- 지도만 빼기: 공연 상세의 지도 칸과 CSP 변형 `map`을 뺀다. 지도 앱 링크는 남는다.
- 묶음 전체: 구현 커밋을 되돌린다. 계약의 선택 칸은 값이 없으면 예전과 같아 서버에 영향이 없다.

## 남은 위험

- 번역은 기계 번역이다. 원어민 검토 전이라 출시 전 점검 목록에 남는다(§5.12).
- 언어 화면은 그 언어 문구집 하나(압축 약 90KiB)를 늦게 더 받는다.
- 언어 주소 가운데 첫 JS 예산이 재는 것은 `/en` 하나다(리뷰 RV-02). `/en/my/tickets`(164.6kB, 한도 166kB)·`/en/events/<id>`(188.3kB, 한도 203.3kB)는 새 기준선 열쇠가 필요해 넣지 않았다. 언어 셸이 1.4kB~4.4kB 사이로 커지면 `/en`은 통과하고 `/en/my/tickets`만 한도를 넘는데 CI는 모른다. 기준선 열쇠를 더할지는 소유자 결정이다.
- 결제 화면(`_pages/checkout/model/view.ts`)의 `SORT_NOTICE.HYBRID`는 옛 문구 그대로다. 소유자 요청이 공연 상세만 말해 이 묶음에서 바꾸지 않았고, 소유자에게 묻는다.
- 카카오 공유로 갈지 고르는 코드가 화면 부품(`CopyShare.tsx`) 안에 있어, `SHARE-KAKAO ④`는 원문 구조로만 본다(눌러서 확인하지 않는다).
- 카카오 SDK의 `integrity`(SRI) 값이 카카오 2.8.1 실제 파일과 같은지는 받아 보고 확인하지 않았다.
- 정적 화면을 CDN이 내는 운영에서는 나라에 따른 첫 이동을 엣지 함수도 해야 한다(ADR-0461 '남는 한계').
- 다른 묶음이 새 한국어 문구를 더하면 `FE-T19 L10N-PHRASE`가 번역을 요구한다. 이 묶음을 옮기며 좌석 자동 배정 문구 9개를 그렇게 더했다.
- OpenStreetMap 끼워 넣기는 그쪽 사용 정책과 응답 시간에 기댄다.
- 소셜 로그인과 카카오톡 공유는 실제 키로 한 번도 돌려 보지 않았다. 키를 넣은 첫 시험에서 돌아올 주소·도메인 등록 문제가 나올 수 있다.
- `navigator.share`가 없고 클립보드도 막힌 브라우저에서는 사라진 기능인 `document.execCommand('copy')`에 기댄다. 이것마저 안 되면 '복사 실패'를 알릴 뿐이다(소유자가 말한 외부 라이브러리 받침은 없다).
- 문자 공유를 보일지는 사용자 에이전트 글자로만 가른다. ADR-0461 결정 7은 '손가락으로 쓰는 기기'라 했지만 코드는 휴대폰만 보이고 태블릿은 숨긴다.

## 실패 확인

정방향 묶음이라 기준 트리에서 실패하는 것을 먼저 보지 않았다. 대신 바탕(`7ae5f5638`) 위에 구현을 올린 트리에서 구현 담당이 처음 돌렸을 때 실패한 것과 고친 것을 적는다(계획 담당은 다시 돌리지 않았다).

| 명령 | 처음 결과 | 까닭과 고침 |
| --- | --- | --- |
| `pnpm --filter @peaket/web test` | 1,557개 가운데 3 실패 | `FE-T19 L10N-PHRASE ①·③`: 바탕에 새로 들어온 좌석 자동 배정 문구 9개의 번역이 없고 옛 문구 둘이 남았다 → 세 언어에 더하고 `--prune`. `FIX-demo-findings T2 ①`: 공연 상세 변형을 두 개로 고정해 두었다 → `map`·`kakaoShare`를 더한다(정본 글 상자에 이미 있다) |
| `playwright.csp.config.mjs` | 109개 가운데 3 실패(세 엔진의 배너 대비 하나씩) | 배너 막의 클래스가 `bg-(--scrim)`에서 그라데이션으로 바뀌어 고르는 자리가 비었다 → 고르는 자리만 고친다 |
| ASVS 3.3.1 대조 | 어긋남 | 언어 쿠키 이름에 `__Host-`·`__Secure-` 앞머리가 없었다 → `__Host-peaket_locale` |

시험 담당이 더하거나 세게 한 시험은 구현을 잠깐 틀리게 바꿔 실패하는지 보았다. 모두 되돌린 뒤 구현 파일의 SHA1이 처음과 같음을 확인했다.

| 시험 | 틀리게 바꾼 구현 | 결과 |
| --- | --- | --- |
| `L10N-COOKIE ①·②` | 쿠키에 `Domain`을 넣거나 `Secure`를 뺀다 | 실패 |
| `L10N-COOKIE ③` | `provider.tsx`의 쿠키에서 `Secure`를 뺀다 | 실패 |
| `SHARE-KAKAO ①` | 키 확인이 늘 참을 돌려준다 | 실패 |
| `SHARE-KAKAO ②` | 스크립트의 `integrity`를 지운다 | 실패 |
| `SHARE-KAKAO ③` | 실패 때의 `loading = null`을 지운다 | 실패 |
| `SHARE-KAKAO ④` | `toKakao` 앞의 키 확인 조건을 지운다 | 실패 |
| `MAP-CSP ①` | 셔플 검증 화면에도 변형 `map`을 붙인다 | 실패 |
| `DEMO-API ⑱·⑳` | 포스터·굿즈 그림 파일을 치운다 | 실패 |

마지막 실행(시험 담당): `@peaket/web` 1,566개 통과·실패 0, `@peaket/config` 223개 통과, `tools/web-checks/budgets/routes.test.mjs` 5개 통과.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | web-polish-plan | claude-opus-5-5 | 2026-12-15T11:31+09:00 | 2026-12-15T11:39+09:00 |
| impl | fan-web-polish | claude-opus-5-5 | 2026-12-14T00:00+09:00 | 2026-12-15T11:29+09:00 |
| test | web-polish-test | claude-opus-5-5 | 2026-12-15T11:31:58+09:00 | 2026-12-15T11:36:51+09:00 |
| review | web-polish-review | claude-opus-5-5 | 2026-12-15T11:39+09:00 | 2026-12-15T11:56+09:00 |

시험 초안은 impl(`fan-web-polish`)이 썼고, test(`web-polish-test`)가 하나씩 읽고 고쳐 맡는다. impl 시작은 날짜(2026-12-14)만 알아 그날 0시로 적었다. review의 시각은 계획을 넘긴 때로 적어 두었고, 리뷰 담당이 맡을 때 자기 줄을 고친다.

## 리뷰

### 시험·보안 리뷰

시험 커밋 `accb97b93`과 구현 커밋 `a8763a1a9`의 보안 관련 파일(`packages/config/headers/security-headers.mjs`, `apps/web/src/_app/security/page-headers.ts`, `apps/web/proxy.ts`, `shared/i18n/locale-choice.ts`·`locale-cookie.ts`·`locale-routes.ts`·`jsx/provider.tsx`, `features/copy-share/kakao.ts`·`CopyShare.tsx`·`share.ts`, `_pages/event-detail/model/venue-map.ts`·`ui/VenueSection.tsx`, `tools/web-checks/budgets/routes.mjs`, `docs/security/asvs/frontend.md` 3.3.1·3.6.1)를 계획·ADR-0461과 견줘 읽었다(2026-12-15). 이 PC에서 보안 관련 시험 여섯 파일(`locale-choice`·`locale-cookie`·`kakao`·`share`·`venue-map`·`page-headers`)을 돌려 45개 통과를 보았다. 웹 단위 전체(1,566)와 브라우저 검사는 다시 돌리지 않았다.

**잘 본 것**

- **언어 쿠키**: `L10N-COOKIE ①`은 실제 `NextRequest`로 `proxy`를 불러 `Set-Cookie`를 읽고, 이름·`Secure`·`Path=/`·`SameSite=Lax`·180일·`Domain` 없음과 307의 `private, no-store`를 정본(ADR-0461 결정 2) 값으로 단언한다. 코드 상수를 가져다 쓰지 않고 이름·기간을 시험에 따로 적었다. `②`는 나라·쿠키로 옮길 때와 옮기지 않을 때 쿠키를 싣지 않음을 본다. 쿠키 값은 읽을 때 `asLocale`로 넷 가운데 하나만 받고(`L10N ③`의 `<script>`), 화면이 적는 값도 경로 매개변수에서 온 로케일뿐이다. `docs/security/asvs/frontend.md` 3.3.1의 새 문장(두 곳이 적고, 속성이 같고, `HttpOnly`가 없는 까닭, 린트가 아니라 리뷰로 본다)은 코드와 맞는다. 옛 문장의 '`document.cookie` 쓰기를 금지하는 린트'는 실제로 없던 것이라 고친 쪽이 맞다.
- **307이 캐시되지 않는다**: 이동 응답에 `private, no-store`가 붙고 `①`이 단언한다. 옮기지 않는 응답에는 쿠키가 실리지 않는다(`②`).
- **CSP 변형**: `MAP-CSP ①`이 실제로 나가는 정책 글을 화면마다 만들어, 세 출처가 공연 상세 두 주소에만, 그리고 `frame-src`·`script-src`·`form-action`에만 들고 `connect-src`·`img-src`·`default-src`에는 없음을 본다. 셔플 검증 화면에 `map`을 붙인 틀린 구현에서 실패를 봤다는 기록도 있다. 공연 상세는 묶음 A(`'strict-dynamic'` 없이 출처 목록을 쓰는 틀)라 `script-src https://t1.kakaocdn.net`이 실제로 듣는다.
- **카카오 SDK**: 판을 고정한 주소, `integrity`, `crossorigin="anonymous"`, 누를 때 한 번, 실패하면 떼고 다시 받기를 `SHARE-KAKAO ①~③`이 가짜 문서로 본다. 가짜는 `document.createElement`·`head.append`·`Kakao` 셋뿐이고 업무 로직이 아니어서 mock-policy에 걸리지 않는다. 환경값은 `afterEach`에서 되돌린다.
- **지도 주소**: `mapEmbedUrl`은 숫자만 `toFixed`로 넣고 `URLSearchParams`로 감싼다. 지도 앱 링크는 `encodeURIComponent`로 주소를 감싸 `VENUE-MAP ②`가 `/`·`?`·`#`·`&`가 경로·쿼리를 바꾸지 못함을 본다. 좌표가 지구 밖이면 지도를 그리지 않는다(`③`). 프레임은 다른 출처라 `sandbox="allow-scripts allow-same-origin allow-popups"`가 우리 출처 권한을 넘기지 않는다.
- **시연 자료 시험**: 시각을 주입하고(`now`), 시험마다 서버를 새로 띄워 닫으며, 계약 Zod로 모르는 칸까지 본다(`conforms`). 실제 포트(127.0.0.1:0)를 여는 것은 같은 폴더 `mock-api.test.mjs`와 같은 방식이라 지적하지 않는다. 고정 대기·벽시계 단언·skip은 없다.
- 시험 이름에 ID와 번호가 모두 있다.

**확인하지 못한 것**

- 카카오 SDK 2.8.1 실제 파일의 sha384가 `SDK_SRI`와 같은지(파일을 받지 않았다). 다르면 키를 넣은 첫 공유에서 브라우저가 스크립트를 막고 주소 복사로 넘어간다.
- 카카오 `Share.sendDefault`가 `sharer.kakao.com` 양식 말고 다른 출처(`connect-src` 등)를 더 부르는지. 키를 넣고 공연 상세 CSP 아래에서 눌러 본 적이 없다.
- 운영 빌드의 첫 JS 값(감독이 잰 값을 그대로 믿었다)과 CSP 브라우저 검사(세 엔진).

**지적**

- **RV-01(보통, 자리 `apps/web/src/shared/i18n/locale-choice.ts` `chooseLocale`의 `?lang=ko` 갈래, 고칠 쪽 impl과 test)**: 열린 이동(open redirect)을 막는 장치가 규칙 함수에 없다. `?lang=ko` 갈래는 `hasLocalePage`도 거치지 않고 `i.pathname`을 그대로 이동 주소로 쓰고, `proxy.ts`는 그것을 `new URL(choice.location, req.nextUrl)`로 푼다. 경로가 `//evil.example/x`이면 프로토콜 상대 주소가 되어 다른 호스트로 간다. 이 worktree에서 실제 `NextRequest`로 `proxy`를 불러 확인했다: `https://www.peaket.example//evil.example/x?lang=ko` → 307 `Location: https://evil.example/x`(일회용 스크립트, 지웠다). Next.js 16 standalone 서버는 미들웨어 전에 `//`·`\`를 308로 정리하므로(`resolve-routes.js`) 지금 운영에서 바로 열리지는 않지만, ADR-0461 '남는 한계'가 CDN 엣지 함수에 '같은 규칙'을 쓰라고 하고 그 자리에는 이 정리가 없다. 정본 §5.14.3 `safeNext()`와 같은 꼴 검사(`/`로 시작하고 `//`·`/\`로 시작하지 않으며 백슬래시가 없다)를 `chooseLocale` 첫머리에 두어 어긋나면 `stay`를 돌려주고, `NFR-024 L10N ⑪`(새 번호)로 `//evil.example`·`/\evil.example`에 `?lang=ko`를 붙여도 옮기지 않음을 단언한다. `?lang=ko` 갈래가 처리기·로케일 화면 없는 경로(`/staff?lang=ko` 등)에도 쿠키를 적는 것은 해가 없지만, 같이 고친다면 `hasLocalePage(path) || path === '/'`처럼 화면에만 좁히는 편이 규칙 설명(ADR-0461 결정 1 '접두 없는 주소로 온 화면 요청에서만')과 맞다.
- **RV-02(보통, 자리 `tools/web-checks/seed-css/apps.mjs` 웹 `pages`와 `tools/web-checks/budgets/js-baseline.json`, 고칠 쪽 test)**: 언어 주소의 첫 JS를 CI가 재지 않는다. 언어 화면은 한국어 화면과 다른 코드(`LocaleProvider`, 로케일 레이아웃)를 첫 JS에 더 싣고, 감독 값으로 `/en/my/tickets` 164.6kB는 한도 166kB까지 1.4kB만 남는다. 이 묶음 뒤에 언어 쪽 코드만 커져도 한국어 주소만 재는 `js.spec.mjs`는 알 수 없다. 언어 주소는 이제 모든 팬 화면에 열린 공개 주소이고 나라에 따라 첫 방문이 그리로 가므로 남은 위험보다 지적으로 둔다. `/en`·`/en/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01`·`/en/my/tickets`(언어 하나면 문구집만 다르다)를 웹 `pages`에 같은 행으로 더한다. 예산을 넘는 주소(`/en`·`/en/my/tickets`는 한국어 주소처럼 §5.8 예산을 넘을 것이다)는 새 열쇠의 기준선을 잰 값으로 적어야 하는데, 이것이 목표 5 '기준선을 올리지 않는다'에 걸린다고 감독이 보면 소유자에게 묻고, 그 사이에는 '남은 위험'의 해당 줄을 '측정 경로에 넣지 않았다 — 소유자 결정 대기'로 고친다. 이때 `js.spec.mjs`는 `maxRedirects: 0`으로 200을 기대하므로, 측정 요청에 나라 머리가 없어 옮기지 않는다는 전제도 주석으로 남긴다.
- **RV-03(낮음, 자리 `tools/web-checks/budgets/routes.mjs` `parseRouteSource`, 고칠 쪽 test)**: 경로 원천을 `cached('…')`·`req('…')` 글자 줄로만 읽는데, 언어 주소는 이제 `ROUTES`가 펼침으로 만들어 읽히지 않는다. 그래서 '한 경로도 빠뜨리지 않는다' 표에서 로케일 화면 39개가 말없이 빠졌다(48 → 47은 그 결과다). 지금은 한국어 주소와 같은 행이라 값이 틀리지 않지만, 새 화면을 `LOCALE_PATTERNS`에만 더하는 실수는 이 검사가 못 본다. `LOCALE_PATTERNS`를 읽어 `/[locale]…` 행을 같은 행으로 매기거나, 표 주석에 '로케일 주소는 이 검사 밖'을 적고 `page-headers.test.mjs`의 폴더 대조가 대신 지킨다고 가리킨다.
- **RV-04(낮음, 자리 `docs/frontend.md` §5.14.2와 `docs/security/asvs/frontend.md` 3.6.1, 고칠 쪽 impl)**: 3.6.1 문장이 '외부 스크립트는 … 둘이고' 뒤에 카카오를 넣어 셋째 외부 스크립트가 생겼는데, '그래서 §5.14 외부 스크립트 결정 표에 적는다'가 가리키는 §5.14.2 표에는 카카오 줄이 없다. 카카오는 SRI를 걸 수 있어 '못 거는 이유' 표의 대상이 아니라면 3.6.1 문장을 '외부 스크립트는 셋이고, 카카오는 SRI를 건다. SRI를 못 거는 둘은 §5.14.2 표에'처럼 고치고, §5.14.2에 '누를 때만 싣는 카카오 SDK는 SRI를 걸어 이 표 밖'이라고 한 줄 둔다. `tools/web-checks/csp/web.spec.mjs`의 출처 대조도 누르기 전 문서만 보므로 카카오는 그 검사 밖이라는 점을 함께 적는다.
- **RV-05(낮음, 자리 `locale-cookie.test.mjs` `L10N-COOKIE ③`, `kakao.test.mjs` `SHARE-KAKAO ④`, 고칠 쪽 test, 합치기를 막지 않음)**: 두 시험은 원문 글자를 정규식으로 찾아 차례를 본다(구조 단언). 이름을 바꾸거나 줄을 나누면 실패하고, 반대로 `catch` 안에서 아무것도 하지 않는 등 의미가 틀려도 글자 차례만 맞으면 통과한다. 계획 '남은 위험'에 이미 적혀 있으니 지금은 받아들이고, 다음에 이 파일을 고칠 때 `toKakao`의 고르기를 `share.ts`의 순수 함수(키 여부·공유 함수·복사 함수를 받는)로 빼고, 쿠키 글자를 만드는 함수를 `locale-cookie.ts`에 두어 `provider.tsx`가 부르게 하면 둘 다 행동 시험이 된다.
- **RV-06(낮음, 자리 이 계획 '시험' 절 끝 '자동 시험이 없는 요청', 고칠 쪽 test)**: 시험 담당이 16(메뉴 강조)·24(404 셸 없음)·8(문구)의 단위 시험을 더할지 정하라고 했는데 결정이 기록에 없다. 셋 다 더하지 않았다. 16은 화면 부품 안의 한 줄(`useSearchParams().get('status')`)이라 브라우저 확인으로 남겨도 되고, 8은 소유자 문구라 `SORT_NOTICE.HYBRID.steps`의 두 줄을 단언하는 시험이 싸다. 무엇을 더하고 무엇을 브라우저 확인에 남겼는지 한 줄로 적는다.
- **RV-07(낮음, 자리 이 계획 '남은 위험' 마지막 줄, 고칠 쪽 계획 기록)**: `NotificationsLive.tsx` 머리 주석은 이미 '[새로운 알림](처음 여는 탭)·[전체]'로 고쳐져 있다. 낡은 위험 줄이므로 지운다.

판정: **고친 뒤 다시 본다**. RV-01(impl·test)과 RV-02(test, 또는 감독·소유자가 남은 위험으로 둔다는 결정)를 닫으면 나머지는 시험을 고정하는 데 막지 않는다. 다시 볼 때는 `L10N ⑪`을 `?lang=ko` 갈래의 꼴 검사를 지운 구현에서 실패하는지 본다.

#### 다시 본 것(review-fix 커밋 셋)

커밋 `96b77c3ba`(test)·`e1d855c95`(impl)·`c6557620c`(impl)을 앞 지적과 견줘 읽고 돌렸다(2026-12-15). `pnpm --filter @peaket/web test` 1,569개 통과(앞 1,566 + `L10N ⑪` 하나 + `SORT-HYBRID` 둘), `node --test tools/web-checks/seed-css/apps.test.mjs "tools/web-checks/budgets/*.test.mjs"` 65개 통과. 운영 빌드 첫 JS는 다시 재지 않았다(`/en` 165.6kB는 감독 값).

**틀린 구현**: 고치기 전 `locale-choice.ts`(`96b77c3ba` 판)를 임시 파일로 꺼내 지금 시험에 물려 돌렸다. `L10N ⑪`만 실패하고 나머지 9개는 통과했다(임시 파일은 지웠다). 시험 담당이 적은 '고치기 전 14건 실패'와 같은 쪽이다.

- **RV-01 닫힘**: `chooseLocale` 첫머리 `sameOriginPath`가 §5.14.3 `safeNext()`와 같은 꼴(`/`로 시작, `//`·`/\` 아님, 제어 문자·백슬래시·`%2f%2f`·`%5c` 없음)을 보고, 어긋나면 어느 갈래로도 옮기지 않는다. `L10N ⑪`은 까다로운 경로 여덟(`//`, `/\`, 탭·줄바꿈 낀 것, `///`, `%5c`)과 갈래 넷(`?lang=ko`, 쿠키와 함께, 쿠키만, 나라만)을 곱해, 이동 주소가 생기면 그것을 실제 `new URL`로 풀어 같은 출처인지까지 본다. 정상 되돌리기 두 경우도 함께 단언해 막이가 지나치게 넓어지는 것도 잡는다. `?lang=ko` 갈래를 화면 주소로 좁히는 일은 하지 않았다. 해가 없어 지적으로 남기지 않는다.
- **RV-02 닫힘(일부), 나머지는 남은 위험**: `/en`을 홈 행으로 웹 측정 목록에 더했다(165.6kB, 예산 170kB, 기준선 없음). 언어 화면은 모두 같은 로케일 셸을 실으므로 셸 쪽 코드가 커지는 것은 `/en`에서 드러나고, 화면 쪽 코드가 커지는 것은 한국어 주소 측정이 잡는다. 빈틈은 셸이 1.4kB~4.4kB 사이로 커질 때다. 그때 `/en`은 홈 예산 안이지만 `/en/my/tickets`는 한도 166kB를 넘는다. 두 주소를 더하려면 새 기준선 열쇠가 필요하고 이것은 목표 5와 걸려 소유자 결정 몫이라, 이 묶음에서는 남은 위험으로 둔다. '남은 위험' 줄을 그렇게 고쳤다.
- **RV-03 남음(낮음)**: 이 묶음에서 고치지 않았다. 로케일 화면이 같은 행이라 값은 틀리지 않고, 폴더 대조는 `page-headers.test.mjs`가 한다. 다음에 `budgets/routes.mjs`를 고칠 때 함께 고친다. 합치기를 막지 않는다.
- **RV-04 닫힘**: §5.14.2에 카카오 SDK 줄(못 거는 것이 아니라 판 고정·`integrity`·`crossorigin`, 키가 있을 때 누른 순간 한 번, 실패하면 주소 복사)이 생기고, 3.6.1 문장은 'SRI를 거는 외부 스크립트도 §5.14.2 표에 함께 적는다'로 이어져 가리키는 곳과 표가 맞다. 실제 해시 값은 여전히 받아 보지 않았다(앞 '확인하지 못한 것').
- **RV-05 남음(낮음)**: 받아들인 그대로다. 합치기를 막지 않는다.
- **RV-06 닫힘**: 8은 `FR-003 SORT-HYBRID ①②`가 소유자 문구를 글자대로, 한 줄 글의 두 걸음 차례와 옛 문구가 없음을 본다. 기대 문구를 코드 상수에서 가져오지 않고 시험에 적었다. 16·24는 단위 시험이 원문 글자 찾기밖에 안 되어 브라우저 확인에 남긴다는 판단에 동의한다.
- **RV-07 닫힘**: '남은 위험'에서 낡은 줄을 지웠다.
- 감독 요청으로 '남은 위험'에 결제 화면 `SORT_NOTICE.HYBRID`가 옛 문구라는 줄을 더했다(소유자에게 묻는다).

판정: **시험 고정**. 남은 지적 RV-03·RV-05는 낮음이고 합치기를 막지 않는다. RV-02의 나머지는 남은 위험(소유자 결정)이다.

#### 검증에서 찾은 결함(정적 파일을 로케일 404로 고쳐 씀)

커밋 `8a0292efe`(test)·`812e1988f`(impl)을 읽고 `locale-static`·`locale-cookie` 시험을 돌려 5개 통과를 보았다(2026-12-15). 웹 단위 전체(1,571)는 감독 값이다.

- **결함과 고침**: `/[locale]` 홈 틀이 한 조각 주소를 모두 받게 되어, proxy의 '로케일 자리에 모르는 글자' 판정이 `/sale-paused.html`을 404 화면으로 고쳐 썼다. 그래서 월렛 워커의 미리 저장이 실패했다. 고침은 마지막 조각에 확장자가 있는 주소를 이 판정에서 뺀다.
- **새 구멍이 없다**: 예외는 proxy의 404 고쳐 쓰기 하나만 건너뛴다. 헤더와 CSP를 다는 갈래는 그대로 탄다. 이 worktree에서 실제 `NextRequest`로 확인했다(일회용 스크립트, 지웠다): `/fr.html`·`/foo.php`·`/fr/shop/x.html`은 캐시 갈래의 CSP 틀과 보고 모드 정책을, `/fr/my/orders/a.html`은 요청 갈래의 nonce CSP를 받는다. 고쳐 쓰지 않은 주소가 다른 화면에 닿는 일도 없다. 로케일 루트 레이아웃(`LocaleRootLayout.tsx`)이 `isLocale`이 아니거나 `ko`면 `notFound()`를 부르기 때문이다. `/en.json`처럼 matcher가 건너뛰는 확장자는 이 고침 전에도 proxy를 지나지 않았다. 이번 변경과는 상관이 없다.
- **시험이 올바른 까닭으로 본다**: `L10N-STATIC ①`은 `public/` 파일 목록을 실제로 읽어 proxy matcher를 지나는 것만 골라, 고쳐 쓰기도 404도 없음을 본다. 그 목록에 `/sale-paused.html`이 드는지도 단언해, 0개로 통과하는 길을 막는다. 고치기 전 실패는 시험 담당이 보았다. `②`는 예외가 넓어져 `/fr/shop`·`/fr`·`/xx/events/<id>`의 404가 사라지지 않는지, 아는 언어와 한국어 주소는 고쳐 쓰지 않는지를 함께 본다.
- **RV-08(낮음, 남은 위험, 막지 않음)**: 확장자 꼴(`\.[A-Za-z0-9]+$`)은 정적 파일보다 넓다. `/fr.html` 같은 주소는 이제 proxy가 아니라 레이아웃의 `notFound()`로 404가 된다. 404가 된다는 결과는 같지만, 이 자리를 보는 단위 시험이 없다. 렌더를 거쳐야 해서 브라우저나 빌드 검사의 몫이다. 레이아웃의 `notFound()`를 지우면 모르는 언어의 `.html` 주소가 한국어 화면을 그릴 수 있다. 다음에 이 판정을 고칠 때 `public/` 목록으로 좁히는 방안을 함께 본다.

판정: **시험 고정 유지**.
