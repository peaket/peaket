# 작업 계획: FIX-demo-findings-2026-12-14 — 로컬 전체 무대 검토에서 찾은 예매 화면 결함 셋을 고친다

- **묶음**: FIX-demo-findings-2026-12-14(B등급 버그 고침). 소유자가 로컬 데모 무대(`lane4-demo`)를 직접 검토하며 고치기로 했다(2026-12-14).
- **바탕**: `D:/ticketpass/.claude/worktrees/fix-demo-findings`, 기준 `origin/develop` `f30ca04da`.
- **정본**: `docs/frontend.md` §2.7(전체 이동과 클라이언트 이동)·§5.14.1(화면 묶음별 헤더 값)·§5.1, `docs/design/d5-screen-blueprint.md` §5.10(SCR-010 자동 배정), ADR-0212 결정 1, ADR-0225 결정 6, ADR-0259 결정 12, `docs/infra.md` §4.1.
- **말 풀이**: **CSP**는 "이 화면은 이런 곳에서만 스크립트를 싣고 이런 곳으로만 양식을 보낸다"를 적은 응답 머리다. 브라우저는 **처음 연 문서의 CSP**를 그 문서가 끝날 때까지 쓴다. **클라이언트 이동**은 문서를 새로 열지 않고 화면만 바꾸는 이동, **전체 이동**은 문서를 새로 여는 이동이다. **Web Worker**는 화면 밖에서 따로 도는 스크립트이고, 화면이 아니라 **자기 스크립트 응답의 CSP**를 따른다.

## 1. 결함과 원인

1. **D1 본인확인 창이 빈 화면으로 멈춘다.** 홈(`form-action 'self'`)에서 공연 상세로 클라이언트 이동하면 문서의 CSP는 홈의 것이다. 상세의 변형(`humanCheck`·`identityForm`)이 없어 기관 양식 제출을 브라우저가 막는다. 콘솔: `Sending form data to '…' violates … "form-action 'self'"`. 상세를 새로고침하면 된다. 같은 까닭으로 사람 확인 위젯(`script-src`)과 로그인 수단·탈퇴 재인증(`socialLogin`)도 막힌다.
2. **D2 좌석맵이 안 뜬다.** 정적 자산(`/_next/static/*`) 응답에 앱이 CSP를 주지 않아 게이트웨이의 `addIfAbsent`가 API 기본값 `default-src 'none'; frame-ancestors 'none'`을 붙인다. 좌석맵 Worker의 시작 조각이 `importScripts`로 나머지 조각을 가져오지 못한다. 파트너 좌석맵 편집기 Worker도 같은 길이다. 운영의 `www`·`partner` 배포(`screen-app-csp`)는 CSP를 덮지 않으므로 앱이 주는 값이 그대로 나간다.
3. **D3 자동 배정 공연이 막힌다.** 희망 조건은 대기실에서 고르는데, 줄이 없어 바로 입장하면 고를 틈이 없다. 좌석 화면은 저장된 값이 없으면 "희망 조건을 다시 골라 주세요"와 [공연 정보로 돌아가기]만 보이고, 공연 정보 화면에는 고르는 곳이 없다. 정본 d5 §5.10 ⑦의 '수동 선택' 카드(`SeatsPreview.tsx` AutoArea)가 실제 화면(`SeatsLive.tsx`)에는 없다.

## 2. 고치는 법과 공개 인터페이스

### D1 권한이 더 필요한 화면으로는 전체 이동
- 새 파일 `apps/web/src/shared/lib/document-navigation.ts`(순수 함수, DOM·Next 없음):
  - `export interface NavigationRule { pattern: string; needs: readonly string[] }`
  - `export function needsOf(pathname: string, rules: readonly NavigationRule[]): readonly string[]`: 주소 틀(`[이름]`은 조각 하나, 끝 `/` 무시)에 맞는 규칙의 needs. 고정 조각이 많은 틀이 먼저다. 없으면 빈 목록.
  - `export function needsDocumentNavigation(documentPath: string, targetPath: string, rules): boolean`: 목표의 needs 가운데 **문서를 처음 연 주소**의 needs에 없는 것이 하나라도 있으면 true. 같은 문서의 권한에 다 들면 false.
  - `export interface LinkClick { button; metaKey; ctrlKey; shiftKey; altKey; defaultPrevented; href: string; target: string | null; download: boolean }`(원시 값)와 `export function documentNavigationHref(click: LinkClick, documentUrl: string, currentUrl: string, rules): string | null`: 전체 이동해야 하면 그 절대 주소, 아니면 null. 왼쪽 단추·보조키 없음·`defaultPrevented` 아님·`target`이 비었거나 `_self`·`download` 아님·같은 출처·http(s)일 때만 본다. 지금 화면과 경로·쿼리가 같고 조각(#)만 다르면 null. 틀린 주소는 null.
- `apps/web/src/_app/security/page-headers.ts`: `export function navigationRules(group: 'cached' | 'request'): NavigationRule[]`: `ROUTES`에서 그 묶음의 화면(page) 가운데 변형이 있는 것만, needs는 변형 이름. 값을 다른 곳에 옮겨 적지 않는다.
- 새 클라이언트 부품 `apps/web/src/_app/layouts/DocumentNavigation.tsx`: 두 루트 레이아웃이 규칙을 속성으로 넘긴다. 문서를 처음 연 주소를 마운트 때 한 번 기억하고, `window`의 캡처 단계 `click`에서 `documentNavigationHref`가 주소를 주면 `preventDefault()` 뒤 `location.assign()`한다(Next `Link`는 `defaultPrevented`면 스스로 이동하지 않고, 링크의 다른 `onClick`은 그대로 돈다). 첫 JS 예산(`js.spec`)을 넘기지 않게 작게 둔다.
- `router.push`·`replace` 가운데 변형 있는 화면으로 가는 자리(예: 알림함 `NotificationsLive`의 `item.href`)도 같은 판정을 쓴다.
- **다른 선택지**: 캐시 화면 모두에 변형을 더하면 홈·검색까지 바깥 스크립트·양식 출처가 열려 ADR-0259 결정 12('그 줄이 가리키는 화면에만')와 어긋난다. 고르지 않는다. 대가는 홈 → 상세 이동이 문서를 새로 받는 것이다(캐시 화면이라 CDN이 낸다).

### D2 정적 자산의 CSP를 앱이 준다
- `packages/config/headers/security-headers.mjs`: `export function staticAssetCsp(connect: readonly string[]): string`. 값은 `default-src 'none'; script-src 'self'; connect-src 'self' <출처들>; frame-ancestors 'none'`이고 출처는 `renderCsp`와 같은 꼴 검사를 지난다(틀리면 던진다). `unsafe-*`는 없다.
- `apps/web/next.config.ts`·`apps/partner/next.config.ts`의 `headers()`: 운영 빌드에서만 `/_next/static/:path*`에 `Content-Security-Policy`를 붙인다. 웹은 팬 API 출처(`NEXT_PUBLIC_API_ORIGIN`, 없으면 정본 이름)와 그 `wss` 출처, 파트너는 바깥 출처 없음.
- 게이트웨이 정책·`edge-plan.json`은 바꾸지 않는다.

### D3 좌석 화면에서 희망 조건을 고른다
- `apps/web/src/_pages/seats/model/auto-wish.ts`(순수 함수): `export function defaultWish(tiers: readonly { tierId: string }[]): Wish | null`(첫 등급 1매, ADR-0212 결정 1의 기본값. 등급이 없으면 null), `export function validWish(w: Wish, tiers, limit: number): boolean`(그 회차 등급, 1~한도 정수, 2순위는 1순위와 다름).
- `booking-runtime.ts`: `AutoFailure`에 `'choose'`를 더한다. 저장값이 없으면 홀드를 보내지 않고 `choose`다(`wish-error`는 서버의 400·422만). 실패 뒤 `autoHold(wish)`를 다시 부를 수 있고, 그때 앞 실패를 지우고 새 멱등 키를 쓴다. 저장값이 그 회차에 맞지 않으면 없는 것으로 본다.
- `SeatsLive.tsx`: `choose`·`wish-error`·`no-match`면 d5 §5.10 ⑦의 '수동 선택' 카드(새 파일 `ui/AutoWishForm.tsx`: 등급·매수·[배정 요청])를 보인다. 문구는 `choose` "희망 조건을 골라 주세요", 나머지는 정본 그대로. 요청하면 '좌석을 배정하는 중'으로 바뀐다. `unavailable`·`expired`는 지금 그대로다. 자동으로 대신 잡지 않는다(사람이 고르지 않은 가장 비싼 등급을 잡지 않게).

### 시험 담당이 물은 빈칸의 결정(2026-12-14)
1. **로컬 http 출처의 WebSocket**: `staticAssetCsp`는 `renderCsp`의 꼴에 더해 `ws://localhost[:포트]`·`ws://127.0.0.1[:포트]`만 더 받는다(그 밖의 `ws://`는 던진다). 웹 설정은 API 출처가 `https`면 `wss`, 개발용 `http://localhost`·`127.0.0.1`이면 `ws`를 붙인다.
2. **회차에 맞지 않는 저장값**: `SeatsLive.tsx`가 회차 요약을 받은 뒤 `validWish`로 거르고, 맞지 않으면 `autoHold(null)`을 부른다. 실행기는 등급 목록을 받지 않는다.
3. **겹쳐 부르기**: 홀드 요청이 가는 중이거나 이미 잡았으면 `autoHold`는 아무것도 보내지 않고 상태를 바꾸지 않는다.
4. **`LinkClick.href`**: 절대 주소(`anchor.href`)다.

### 시험 리뷰 뒤의 결정(2026-12-14, RV-01·RV-02·RV-04·RV-05)
1. **링크 밖 이동**: 새 파일 `apps/web/src/shared/lib/document-navigator.ts`.
   - `export function rememberDocument(documentUrl: string, rules: readonly NavigationRule[]): void`: 문서마다 처음 부른 값만 기억한다(뒤의 호출은 무시). `DocumentNavigation`이 마운트 때 부른다.
   - `export function openHref(href: string, push: (href: string) => void, o?: { assign?: (url: string) => void; currentUrl?: string }): void`: `href`(상대 주소도 받는다)로 가는 데 권한이 더 필요하면 `assign(절대 주소)`, 아니면 `push(href)`. 아직 기억한 문서가 없으면 `push`. 판정은 `documentNavigationHref`와 같은 함수를 쓴다. 기본값은 `location.assign`·`location.href`다.
   - `export function rememberedHref(click: LinkClick, currentUrl: string): string | null`: 기억한 문서·규칙으로 `documentNavigationHref`를 부른다(기억한 문서가 없으면 null). `DocumentNavigation`의 클릭 처리가 쓴다.
   - 쓰는 자리: `widgets/app-shell/AppShell.tsx`의 `onNavigate`(검색 자동완성), `_pages/notifications/ui/NotificationsLive.tsx`의 `router.push(item.href)` 두 곳. `DocumentNavigation`도 기억한 값을 쓴다(문서 주소를 두 곳에 두지 않는다).
2. **배선**: `CachedRootLayout`은 `navigationRules('cached')`, `RequestRootLayout`은 `navigationRules('request')`를 `DocumentNavigation`에 넘긴다.
3. **다시 고르기**: 카드에서 다시 요청하면 화면이 '좌석을 배정하는 중'으로 바뀌고, 성공하면 처음 요청과 똑같이 배정 결과를 보이고 저장값을 지운다. 앞 실패 화면이 남지 않는다.
4. **보내는 때**: `autoHold`는 고르는 중(`selecting`)에만 보낸다. 판매 일시정지·종료에서는 보내지 않고 상태를 바꾸지 않는다.
5. **로컬 `ws://`**: `staticAssetCsp`에서만 받는다. `renderCsp`의 꼴 검사는 넓히지 않는다.

### 다시 보기 뒤의 결정(2026-12-14, RV-08·RV-09)
- **이동을 스스로 맡는 링크**: 누를 때 다른 일(읽음 처리)을 하고 스스로 옮기는 링크는 `data-self-navigate` 속성을 단다. `LinkClick`에 선택 칸 `selfNavigates?: boolean`을 더하고, 참이면 `documentNavigationHref`는 null이다. `DocumentNavigation`은 누른 `a`의 속성으로 이 값을 채운다. 그 링크의 처리기는 `openHref`로 옮긴다.
- `NotificationRows.tsx`는 `onOpen`이 있을 때만 이 속성을 단다(없으면 보통 링크라 가로채기가 맡는다).

### T6에서 찾은 나머지(2026-12-14, 무대 확인 뒤의 결정)
무대에 올려 눌러 보니 링크·검색 자동완성·좌석맵·자동 배정·알림함은 고쳐졌고, 아래 둘이 남았다.
1. **D1-b 뒤로 가기(RV-07 재현)**: 홈 → 상세 → 홈 → **새로고침** → 뒤로 가기면 홈에서 연 문서로 상세가 그려져 본인확인 창이 다시 막힌다(콘솔 `form-action 'self'`).
   - `document-navigator.ts`에 `export function lacksNeeds(url: string): boolean`을 더한다: 기억한 문서의 권한으로 그 주소의 화면을 쓸 수 없으면 true. 기억한 문서가 없거나 출처가 다르면 false.
   - `DocumentNavigation.tsx`가 `window`의 `popstate`에서 `lacksNeeds(location.href)`면 `location.reload()`를 부른다. 새로 연 문서는 그 주소의 권한을 가지므로 되풀이되지 않는다.
   - 판정 코드를 받기 전에 뒤로 간 경우도 같다: 코드를 받은 직후 지금 주소를 한 번 본다(문서를 처음 연 주소와 다를 때만).
2. **D4 월렛 서비스 워커가 설치되지 않는다(RV-06 재현)**: `/my/tickets/sw.js` 응답에 앱이 CSP를 주지 않아 게이트웨이 기본값 `default-src 'none'`이 붙고, 워커 안의 `fetch`가 모두 막혀 미리 저장이 실패한다(등록 0개·캐시 0개, 오프라인에서 마이 티켓이 안 열린다). D2와 같은 원인이다.
   - `wallet-worker-route.ts`·`push-worker-route.ts`의 응답에 `Content-Security-Policy`를 붙인다. 값은 `staticAssetCsp([])`(같은 출처만)다. 두 워커는 바깥 출처를 부르지 않는다.
   - 시험: 두 경로의 `GET` 응답 머리(기존 경로 시험의 방식을 따른다), 킬 스위치 워커도 같은 머리.

### 문서
- `docs/frontend.md` §2.7·§5.14.1(Worker 문단), `docs/design/d5-screen-blueprint.md` §5.10 상태 표('희망 조건 없음(AUTO)'), `docs/infra.md` §4.1 '응답 머리', 새 ADR-0455.

## 3. 비목표
- 데모 무대의 빈 설정(좌석맵 파일 배포, 대기열 일정 릴레이, 모의 본인확인 주소, `www` 대기실 길)은 고치지 않는다.
- 대기실 화면과 서버 계약은 바꾸지 않는다.

## 4. 시험과 판정(시험 이름에 ID를 단다)
- **T1** `apps/web/src/shared/lib/document-navigation.test.mjs` — `[ASVS v5.0.0-3.4.3]`: 홈 → 상세·로케일 상세·월렛은 전체 이동, 상세 → 홈·상세 → 다른 상세·상세 → 월렛은 클라이언트 이동, 홈 → 검색 null, 홈 → `/events/x/shuffle-proof` null, 보조키·가운데 단추·새 창·내려받기·다른 출처·`mailto:`·조각만 다른 주소 null, 틀린 주소 null, 쿼리·조각 보존.
- **T2** `page-headers.test.mjs`: `navigationRules`가 `ROUTES`의 변형 있는 화면과 하나도 빠짐없이 같고 두 묶음이 섞이지 않는다.
- **T3** `packages/config/headers/headers.test.mjs`: `staticAssetCsp` 값, 틀린 출처 거절, 정본 §5.14.1의 글과 글자까지 같다.
- **T4** 두 앱 `next.config.ts`의 `headers()`: 운영이면 `/_next/static/:path*`에 값이 있고 API·WebSocket 출처가 환경 값을 따른다. 개발이면 비었다.
- **T5** `apps/web/src/_pages/seats/model/auto-wish.test.mjs`와 예매 실행기 시험: 저장값 없음 → 요청 0번·`choose`, 고른 뒤 요청 1번·홀드, 400·422 → `wish-error`, 409 → `no-match`, 다시 고르면 멱등 키가 다르다, 한도·등급 밖 값 거절.
- **T6** 실제 확인: 로컬 무대에서 웹 이미지를 다시 만들어 홈 → 상세 → 본인확인, 무대의 정적 파일 우회 길을 뺀 좌석맵, 희망 조건 없는 페스티벌 예매를 눌러 본다.
- **T7** 링크 밖 이동과 배선(RV-01): `document-navigator.test.mjs`와 원본을 읽는 배선 시험.
- T6에는 검색 자동완성 → 상세 → 본인확인과, 상세 → 홈 → 새로고침 → 뒤로 가기도 넣는다(RV-07).
- 이웃: 웹·파트너·config 시험 전체, 타입 검사, 뿌리 lint, 문서 점검, 첫 JS 예산.

## 실패 확인

2026-12-14, 기준 `f30ca04da`에 시험만 더한 트리. 폴더마다 `node --test <파일>`로 돌렸다.

| 시험 | 폴더와 파일 | 새 시험 | 결과와 까닭 |
| --- | --- | --- | --- |
| T1 ①~⑩ | `apps/web` `src/shared/lib/document-navigation.test.mjs` | 10 | 파일째 실패: `document-navigation.ts`가 없다 |
| T2 ①② | `apps/web` `src/_app/security/page-headers.test.mjs` | 2 | 2 실패: `navigationRules is not a function`, `document-navigation.ts`가 없다. 기존 17 통과 |
| T3 ①~⑤ | `packages/config` `headers/headers.test.mjs` | 5 | 4 실패: `staticAssetCsp is not a function`, 정본 §5.14.1에 값이 없다. ⑤는 지금도 통과한다(`renderCsp`가 로컬 `ws://`를 계속 거절하는지 지키는 시험, RV-05). 기존 11 통과 |
| T4 ①~④ | `apps/web` `server/static-asset-headers.test.mjs` | 4 | 4 실패: 설정에 `headers()`가 없다 |
| T4 ⑤⑥ | `apps/partner` `next-config.test.mjs` | 2 | 2 실패: 위와 같다 |
| T5 ①~④ | `apps/web` `src/_pages/seats/model/auto-wish.test.mjs` | 4 | 파일째 실패: `auto-wish.ts`가 없다 |
| T5 ⑤~⑪ | `apps/web` `src/_pages/seats/model/hold-lifecycle.test.mjs` | 7 | 6 실패: ⑤ `choose` 대신 `wish-error`, ⑦ 다시 보내는 동안 앞의 `no-match`가 남는다, ⑧ 서명 키를 못 읽은 때 앞의 `no-match`가 남는다, ⑨ 요청이 가는 중에 다시 부르면 요청이 2번이다, ⑩ 잡은 뒤에 불러도 요청이 2번이다, ⑪ 일시정지(423)·판매 종료(410)·세션 끝에서 불러도 요청이 2번이다(RV-04). ⑥은 지금도 통과한다(400·422·409 구분은 이미 있는 동작을 지키는 시험). 기존 19 통과 |
| T7 ①~⑥·⑫⑬ | `apps/web` `src/shared/lib/document-navigator.test.mjs` | 8 | 8 실패: `document-navigator.ts`가 없다. 시험마다 모듈을 새로 받아 기억한 문서가 섞이지 않는다 |
| T7 ⑦~⑪·⑭ | `apps/web` `src/_app/layouts/document-navigation-wiring.test.mjs` | 6 | 6 실패: 두 레이아웃에 `<DocumentNavigation>`이 없다, `DocumentNavigation.tsx`가 없다, `AppShell.tsx`·`NotificationsLive.tsx`에 `openHref` 호출이 없다, `NotificationRows.tsx`에 `data-self-navigate`가 없다(⑭, RV-08) |
| N-T34 ②(고침) | `apps/web` `src/_pages/notifications/model/inbox.test.mjs` | 0 | 1 실패: 원본에 `router.push(item.href)`가 있기를 보던 단언이 T7과 어긋나 `openHref(item.href, …)`로 고쳤다. 나머지 6 통과 |

- 새 시험 48개 가운데 46개가 실패하고 2개(T3 ⑤, T5 ⑥)는 통과한다. 고친 기존 시험 하나(N-T34 ②)도 실패한다. 저장소 밖 임시 폴더에 만든 간단한 구현으로는 새 시험이 모두 통과했다(시험이 서로 모순되지 않는지 본 것이고, 그 구현은 지웠다).
- 2절 '시험 담당이 물은 빈칸의 결정'에 맞춰 T3 ④(`ws://`는 localhost·127.0.0.1만), T5 ⑨⑩(겹쳐 부르기)을 더하고 T4 ③을 고쳤다(로컬 http 출처면 `ws`까지 값 전체를 본다).
- **T3 ③이 정본에서 찾는 규칙**: `docs/frontend.md` §5.14.1 안에서 한 줄에 든 역따옴표 글 가운데 `default-src 'none'; script-src 'self'; connect-src`로 시작하는 것을 모은다. 운영 이름(`https://api.peaket.example wss://api.peaket.example`)으로 적은 웹 값이 꼭 있어야 하고, 파트너 값(`connect-src 'self'`)은 함께 적어도 된다. 다른 값이 있으면 실패한다.
- 이 worktree는 의존 패키지의 `dist`를 만들지 않아 웹·파트너 시험 전체에는 이 묶음과 상관없는 `ERR_MODULE_NOT_FOUND` 실패가 있다(시험을 더하기 전에도 같다). 전체를 볼 때는 먼저 build한다.

### T6에서 찾은 나머지의 실패 확인(D1-b·D4)

앞 결함의 구현이 들어 있는 같은 트리에서 `apps/web` 폴더의 시험을 `node --test <파일>`로 돌렸다.

| 시험 | 파일 | 새 시험 | 결과와 까닭 |
| --- | --- | --- | --- |
| T7 ⑮~⑰ | `src/shared/lib/document-navigator.test.mjs` | 3 | 3 실패: `lacksNeeds is not a function`. 앞 시험 8 통과 |
| T7 ⑱⑲ | `src/_app/layouts/document-navigation-wiring.test.mjs` | 2 | 2 실패: `DocumentNavigation.tsx`가 `lacksNeeds`를 가져오지 않고 `popstate`를 듣지 않는다. 앞 시험 6 통과 |
| D4 ①~③ | `src/_app/workers/worker-headers.test.mjs`(새) | 3 | 3 실패: 월렛·킬 스위치·푸시 워커 응답에 `Content-Security-Policy`가 없다(`null`). 본문과 기존 머리 단언은 그 앞에서 통과한다 |

- 더한 8개는 모두 실패한다(새 시험은 합쳐 56개). 앞에서 고정한 시험의 단언은 바꾸지 않았다.
- 저장소 밖 임시 구현으로는 8개가 모두 통과했다. 틀린 배선 다섯(직후 확인 없음 둘, 기억하기 전에 확인, 판정과 상관없이 다시 읽기, 판정을 뒤집음)은 T7 ⑱이나 ⑲가 잡았다.
- D4는 기존 경로 시험(`pwa-config.test.mjs`, 원본을 읽음)과 달리 처리기 `GET`을 실제로 불러 응답 머리를 본다. Next.js의 `connection`·`cacheLife`만 빈 함수로 둔다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| 계획 | demo-findings-plan | claude-opus-5-5 | 2026-12-14T13:50:00+09:00 | 2026-12-14T14:06:00+09:00 |
| 시험 | demo-findings-test | claude-opus-5-5 | 2026-12-14T14:06:32+09:00 | 2026-12-14T15:22:31+09:00 |
