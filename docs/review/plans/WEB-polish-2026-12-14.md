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

**자동 시험이 없는 요청**: 3(부드러운 스크롤), 8(하이브리드 문구), 9(모달 정렬), 10(입력칸 초점·누르는 자리), 12(찜 움직임), 14(딤 층), 16(메뉴 강조), 18의 조작(5초·끌기), 19(움직임), 21(툴팁), 22(카드 크기), 24(404 셸 없음), 26(그림 배치). 시험 담당은 이 가운데 단위 시험으로 볼 만한 것(16의 강조 규칙, 24의 셸 없음, 8의 문구)을 더할지 정하고, 나머지는 브라우저 확인에 남긴다.

## 구현 뒤 확인

1. `pnpm exec turbo run typecheck` (web·ds·config·partner), `pnpm lint`, `pnpm --filter @peaket/web test`, `pnpm --filter @peaket/ds test`, `pnpm --filter @peaket/config test`, `contracts`·`api-client` `gen:check`·`test`, `node tools/ci/gateway-routes.mjs`, `node apps/web/scripts/l10n-phrases.mjs --check`, `node --test "tools/ci/*.test.mjs"`, 문서 점검(`python tools/doc-check/check_all.py`).
2. 운영 빌드로 `playwright.budgets.config.mjs --project=js --project=isr --project=seo`(웹 화면), `playwright.csp.config.mjs`, `playwright.reflow.config.mjs`(세 엔진).
3. 첫 JS가 어느 경로든 한도를 넘으면 예산을 올리지 말고 멈춘다.

## 되돌리기

- 첫 언어 자동 이동만 끄기: `proxy.ts`의 `localeRedirect` 한 곳(ADR-0461 '되돌릴 조건').
- 지도만 빼기: 공연 상세의 지도 칸과 CSP 변형 `map`을 뺀다. 지도 앱 링크는 남는다.
- 묶음 전체: 구현 커밋을 되돌린다. 계약의 선택 칸은 값이 없으면 예전과 같아 서버에 영향이 없다.

## 남은 위험

- 번역은 기계 번역이다. 원어민 검토 전이라 출시 전 점검 목록에 남는다(§5.12).
- 언어 화면은 그 언어 문구집 하나(압축 약 90KiB)를 늦게 더 받는다.
- 로케일 주소(`/en/events/…` 등)가 첫 JS 예산을 재는 경로 원천(`tools/web-checks/budgets`)에 없어 재지 않는다. 리뷰 담당이 확인한다.
- 카카오 공유로 갈지 고르는 코드가 화면 부품(`CopyShare.tsx`) 안에 있어, `SHARE-KAKAO ④`는 원문 구조로만 본다(눌러서 확인하지 않는다).
- 카카오 SDK의 `integrity`(SRI) 값이 카카오 2.8.1 실제 파일과 같은지는 받아 보고 확인하지 않았다.
- 정적 화면을 CDN이 내는 운영에서는 나라에 따른 첫 이동을 엣지 함수도 해야 한다(ADR-0461 '남는 한계').
- 다른 묶음이 새 한국어 문구를 더하면 `FE-T19 L10N-PHRASE`가 번역을 요구한다. 이 묶음을 옮기며 좌석 자동 배정 문구 9개를 그렇게 더했다.
- OpenStreetMap 끼워 넣기는 그쪽 사용 정책과 응답 시간에 기댄다.
- 소셜 로그인과 카카오톡 공유는 실제 키로 한 번도 돌려 보지 않았다. 키를 넣은 첫 시험에서 돌아올 주소·도메인 등록 문제가 나올 수 있다.
- `navigator.share`가 없고 클립보드도 막힌 브라우저에서는 사라진 기능인 `document.execCommand('copy')`에 기댄다. 이것마저 안 되면 '복사 실패'를 알릴 뿐이다(소유자가 말한 외부 라이브러리 받침은 없다).
- 문자 공유를 보일지는 사용자 에이전트 글자로만 가른다. ADR-0461 결정 7은 '손가락으로 쓰는 기기'라 했지만 코드는 휴대폰만 보이고 태블릿은 숨긴다.
- `_pages/notifications/ui/NotificationsLive.tsx` 머리 주석(4번째 줄)이 아직 탭을 '[전체]·[읽지 않음]'으로 적는다. 리뷰에서 함께 본다.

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
| review | web-polish-review | claude-opus-5-5 | 2026-12-15T11:37+09:00 | 2026-12-15T11:37+09:00 |

시험 초안은 impl(`fan-web-polish`)이 썼고, test(`web-polish-test`)가 하나씩 읽고 고쳐 맡는다. impl 시작은 날짜(2026-12-14)만 알아 그날 0시로 적었다. review의 시각은 계획을 넘긴 때로 적어 두었고, 리뷰 담당이 맡을 때 자기 줄을 고친다.
