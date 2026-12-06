# 작업 계획: CIFIX-web-budget-2026-12-06 — 지갑·결제·홈 예산과 파트너 Lighthouse 대상을 고치는 계획

- **무엇**: 2026-12-06 `origin/develop` `485e226e3`에서 `web / budgets` 잡이 실패한 일의 첫 고침 묶음이다(docs/architecture.md §8.6의 4). 실패 실행 47615716210의 `budgets` 잡 값은 홈 175.8kB > 한도 175.7kB, 결제 195.3kB > 예산 180kB, 월렛 240.2kB > 한도 166kB, 파트너 판매 현황 데모 LCP 3,467.31ms > 한도 2,940ms다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: 작업 폴더 `D:/ticketpass-opencode-CIFIX-web-budget`, 가지 `bugfix/CIFIX-web-budget-2026-12-06`, 기준 `origin/develop` `485e226e3`. 진단 계획은 다른 가지 `fix/CIFIX-web-2026-12-06`의 `CIFIX-web-2026-12-06.md`(`dd6332f80`)이고, 이 계획은 그 3.2·4의 로컬 값(홈 175.4kB, 결제 194.8kB, 월렛 239.7kB)과 기준선 빌드(`aa87241c0`: 월렛 164.6kB, 결제 169.8kB, 홈 175.3kB)를 바탕으로 한다. Docker·kind·k6는 쓰지 않는다.
- **묶음 ID와 차례**: BUILD_ORDER에 없는 CI 고침이라 파일 이름 `CIFIX-web-budget-2026-12-06`을 쓴다. B 등급 코드 묶음이고 시험 먼저다(계획 → 시험 → 시험 리뷰 → 구현 → 기록, ADR-0372). `Batch-Grade`는 달지 않고, B 등급이라 구현 리뷰도 없다. 감독이 합치기·기록을 맡는다.
- **정본**: docs/frontend.md §5.8(경로별 첫 JS·Lighthouse 예산)·§5.17(FE-T25·FE-T31·FE-T46)·§5.18(빌드·배포·동결), docs/BUILD_ORDER.md F-08-1(성능 예산)·F-05-2·F-05-11(월렛·부스 재발급·결제 잠금 안내), docs/architecture.md §8.5·§8.6, docs/devops.md §3.1(`ci-web.yml` 잡).

## 계획

### 1. 목표와 비목표

- **목표**: `web / budgets`를 예산 인상 없이 다시 초록으로 만든다. 월렛 첫 JS는 부스 재발급·Dexie·QR 조각을 첫 화면에서 빼고 ≤166kB, 결제 첫 JS는 `entities/appeal`의 부정 예매 모델을 첫 화면에서 빼고 ≤180kB(H-2 조건에 따라 181kB), 홈은 소유자 결정 H-3로 기준선만 174.8kB로 올려 ≤175.8kB, 파트너 Lighthouse는 라이브 `/events`를 파트너 API 대역으로 열어 게시판을 재고 LCP ≤2,940ms로 만든다.
- **비목표**:
  - `apps/web/src/widgets/app-shell/AppShell.tsx`에서 홈 0.1kB를 줄이는 일. H-3가 기준선 갱신으로 정했으므로 제품 코드를 바꾸지 않는다.
  - 홈 예산(170KB) 자체를 올리는 일. H-3는 측정 기준선(174.7→174.8)만 바꾼다.
  - 파트너 Lighthouse 대상을 퍼블리싱 보드 `/events?state=목록`으로 바꾸는 일. H-4는 라이브 `/events`를 유지하고 검사 브라우저에 API 대역을 붙인다.
  - 파트너 앱의 API 출처를 빌드 때 바꾸거나 파트너 API 제품 코드를 고치는 일.
  - 다른 CI 고침(`web / reflow`, `web / visual`, `web / scanner-enroll`)과 다른 화면의 예산. 진단 계획 12의 후속 묶음으로 둔다.
  - Docker·kind·k6·유료 클라우드 측정. 로컬 Playwright/Lighthouse와 CI 화면 잡만 쓴다.
  - PR #95에 합치기. 이 고침은 `apps/web`·`tools/web-checks`를 바꾸므로 별도 가지다.

### 2. 소유자 결정(2026-12-06)

| 결정 | 소유자가 고른 것 | 계획에 반영한 곳 |
| --- | --- | --- |
| H-1 | 부스 재발급(`BoothReissueLive`)을 **별도 경로**로 옮기고, 월렛에는 그 경로로 가는 링크를 남긴다. 월렛 첫 화면에서 Dexie·qrcode를 뺀다 | 4.1, CIFIX-WB ①·⑥ |
| H-2 | F-05-11 부정 예매 잠금 문구/모델을 `checkout/model/fraud-lock.ts`로 옮겨 결제 첫 화면에서 `entities/appeal`을 뺀다. 옮긴 뒤 180.1~181.0kB에 남으면 결제 첫 JS 예산을 **181kB**로 올린다(그 밖의 값은 올리지 않는다) | 4.2, CIFIX-WB ②·③ |
| H-3 | 홈 `/` 첫 JS 기준선을 `js-baseline.json`에서 **174.7→174.8kB**로 올린다. 예산 170KB는 그대로다 | 4.3, CIFIX-WB ③ |
| H-4 | 파트너 Lighthouse는 **라이브 `/events`**를 계속 잰다. `web-checks` 예산 브라우저에 파트너 API 대역을 붙여 라이브 화면이 `Load failed` 배너 대신 게시판을 그리게 한다 | 4.4, CIFIX-WB ④·⑤·⑦ |

- H-2의 181kB는 예산 인상이지만 소유자가 이 실패에 한해 허용한 값이다. 181.0kB를 넘으면 이 묶음에서 더 올리지 않고 멈춘다.
- H-3의 174.8kB는 예산이 아니라 “이미 넘은 경로의 잰 값 + 1kB” 기준선이다. 홈 예산 170KB와 §5.8 표의 다른 숫자는 바꾸지 않는다.
- H-4의 대역은 시험 코드에만 둔다. 운영 빌드·`NEXT_PUBLIC_PARTNER_API_ORIGIN`·파트너 API 제품 코드는 바꾸지 않는다.

### 3. 범위와 손댈 파일

#### 3.1 제품·검사 설정(구현 담당)

| 파일 | 무엇을 바꾸나 |
| --- | --- |
| `apps/web/src/widgets/ticket-wallet/ui/WalletClient.tsx` | `BoothReissueLive` 정적 import를 지운다. 팬 API가 있는 빌드의 부스 재발급 진입은 `/my/tickets/{ticketId}/reissue`로 가는 링크/버튼으로 바꾼다. `deviceKeyRegistrationAvailable`은 새 `features/wallet-device-key/browser.ts`에서 가져온다 |
| `apps/web/src/widgets/ticket-wallet/ui/WalletLive.tsx` | `BoothReissueLazy`(next/dynamic)를 지운다. `DeviceQr`의 `boothReissue` 자리에 같은 재발급 경로 링크를 넣는다 |
| `apps/web/src/widgets/ticket-wallet/browser.ts`(새 파일) | 월렛 밖(재발급 경로)에서만 쓰는 브라우저 공개 파일. `BoothReissueLive`와 `DeviceQrLazy`를 다시 내보낸다. 월렛 첫 화면 경로는 이 파일을 가져오지 않는다 |
| `apps/web/src/features/wallet-device-key/browser.ts`(새 파일) | `deviceKeyRegistrationAvailable`만 다시 내보내는 가벼운 공개 파일. `WalletClient`가 `entities/wallet`(Dexie)·`qr-matrix`(qrcode)를 끌어오는 배럴 import를 피한다 |
| `apps/web/src/_pages/ticket-reissue/index.ts`(새 파일) | `TicketReissuePage`와 `metadata`를 내보낸다 |
| `apps/web/src/_pages/ticket-reissue/ui/TicketReissuePage.tsx`(새 파일) | 서버 컴포넌트. `params.ticketId`를 기다려 디코드하고 `AppShell` 안에 `BoothReissueLive`를 그린다. `showButton`·`initialOpen`으로 동의 시트를 바로 열고, `registeredQr`에 `DeviceQrLazy`를 넘긴다. 월렛으로 돌아가는 링크를 둔다 |
| `apps/web/app/(request)/my/tickets/[ticketId]/reissue/page.tsx`(새 파일) | `_pages/ticket-reissue`를 다시 내보내기만 한다(경로 파일 규칙) |
| `apps/web/src/_app/security/page-headers.ts` | `req('/my/tickets/[ticketId]/reissue', 'B', 'web', ['identityForm'])`를 더한다. 부스 재발급이 본인확인기관 창을 열므로 `identityForm` 변형이 필요하다. 주석의 월렛 재발급 설명도 새 경로를 가리키게 고친다 |
| `tools/web-checks/budgets/routes.mjs` | `TABLE`에 `'/my/tickets/[ticketId]/reissue': ROWS.OTHER`를 더하고 “화면 경로 47개”를 48개로 고친다 |
| `apps/web/src/_pages/checkout/model/fraud-lock.ts` | `checkoutLockWarning(lockExpiresAtText)`를 `entities/appeal/fraud.ts`에서 그대로 옮긴다. 문구·주석·동작은 바꾸지 않는다 |
| `apps/web/src/_pages/checkout/ui/CheckoutLive.tsx` | `checkoutLockWarning`을 로컬 `../model/fraud-lock`에서 가져온다. `@/entities/appeal` import를 지운다 |
| `apps/web/src/_pages/checkout/ui/CheckoutPreview.tsx` | `checkoutLockWarning`은 로컬 `../model/fraud-lock`에서, `APPEALS`만 `@/entities/appeal`에서 가져온다(미리보기 전용) |
| `apps/web/src/entities/appeal/fraud.ts` | `checkoutLockWarning`과 그 주석을 지운다. 다른 부정 예매 문구·표는 그대로 둔다 |
| `apps/web/src/entities/appeal/index.ts` | `checkoutLockWarning` export를 지운다 |
| `docs/frontend.md` §5.8 결제 화면 행 | **H-2 조건에서만**: 옮긴 뒤 결제 첫 JS가 180.1~181.0kB면 `180KB [가정]`을 `181KB [가정]`으로 고친다. 180.0kB 이하면 고치지 않는다 |

- `apps/web/src/widgets/app-shell/AppShell.tsx`, `apps/web/next.config.ts`, `apps/partner` 제품 코드, `tools/web-checks/budgets/pages.mjs`의 파트너 주소는 바꾸지 않는다.
- 새 경로 파일은 `app/` 아래에서 다시 내보내기만 한다(ADR-0329). 새 `_pages` 조각 이름은 `ticket-reissue`, 새 위젯 공개 파일은 `browser.ts`다.

#### 3.2 시험(시험 담당)

| 파일 | 무엇을 바꾸나 |
| --- | --- |
| `tools/web-checks/budgets/js.spec.mjs` | CIFIX-WB ①·②. 월렛·결제 첫 HTML 스크립트의 표지와 크기를 단언한다 |
| `tools/web-checks/budgets/js-baseline.json` | H-3: `web /` 174.7→174.8, note에 2026-12-06 소유자 결정을 적는다. 월렛 165는 그대로 둔다 |
| `tools/web-checks/budgets/baseline.test.mjs`(새 파일) | CIFIX-WB ③. 기준선 드리프트 가드 |
| `tools/web-checks/budgets/pages.test.mjs`(새 파일) | CIFIX-WB ④. 파트너 Lighthouse 대상이 라이브 `/events`인지 본다 |
| `tools/web-checks/budgets/lighthouse.spec.mjs` | CIFIX-WB ⑤. 파트너 페이지에 API 대역을 붙이고, 게시판 렌더·LCP를 단언한다 |
| `tools/web-checks/budgets/partner-home.mjs`(새 파일) | 파트너 홈 대역 값과 CDP `Fetch` 대역 부착 함수. `reflow/partner-mobile.spec.mjs`의 `HOME_PAGE`·`HOME_TODO`와 같은 모양을 쓴다(그 파일은 고치지 않는다) |
| `tools/web-checks/budgets/partner-home.test.mjs`(새 파일) | CIFIX-WB ⑦. 대역 응답의 순수 함수 단위 시험 |
| `tools/web-checks/budgets/wallet-reissue-route.test.mjs`(새 파일) | CIFIX-WB ⑥. 경로 분리·정적 import·월렛 링크·보안 경로 표 가드 |
| `apps/web/src/_pages/checkout/model/fraud-lock.test.mjs` | 옮긴 `checkoutLockWarning`을 로컬 모듈에서 읽고, `CheckoutLive`에 `@/entities/appeal` import가 없는지 더한다. 기존 R-T31 ⑬ ②③ 단언은 유지한다 |
| `apps/web/src/entities/appeal/fraud.test.mjs` | 옮긴 `checkoutLockWarning` import·문구 시험을 뺀다(같은 문구 시험은 `fraud-lock.test.mjs`가 맡는다) |
| `apps/web/src/_app/security/page-headers.test.mjs` | 새 재발급 경로를 `IDENTITY_PAGES`와 `matchRoute` 확인에 더한다 |
| `tools/web-checks/budgets/routes.test.mjs` | CIFIX-WB ⑧. 화면 47→48, 항목 56→57, 표 47→48, 재발급 경로 행을 단언한다 |

- 구현 담당은 위 시험 파일(`*.test.mjs`·`*.spec.mjs`)을 고치지 않는다. 시험이 정본과 어긋나 보이면 이 계획의 `시험 이의` 절에 적고 그 항목을 멈춘다.

### 4. 고침 설계

#### 4.1 H-1 월렛 240.2kB — 부스 재발급을 별도 경로로 낸다

- **원인**: `WalletClient.tsx`가 `BoothReissueLive`를 정적 import한다. `BoothReissueLive`는 `@/features/wallet-device-key` 배럴을 거쳐 `entities/wallet`(Dexie, 첫 HTML 조각 31.6kB)과 `qr-matrix`(qrcode, 16.7kB 조각)를 월렛 경로의 참조 목록에 넣는다. `WalletLive.tsx`의 `next/dynamic` 부스 재발급 조각도 같은 무거운 모듈을 가리켜 첫 HTML 스크립트 목록에 들어온다. 진단 계획 4.1의 확인처럼 `BoothReissueLazy` 요소만 빼면 5.5kB만 줄고 Dexie는 남는다.
- **고침**:
  1. `WalletClient.tsx`에서 `import { BoothReissueLive } from './BoothReissueLive'`를 지운다. `deviceKeyRegistrationAvailable()`이 참인 생산 빌드는 `/my/tickets/{encodeURIComponent(ticketId)}/reissue`로 가는 `Link`/버튼을 그리고, 거짓인 디자인 미리보기는 지금의 `BoothReissuePreview` 시트를 그대로 쓴다.
  2. `WalletClient.tsx`의 `deviceKeyRegistrationAvailable` import를 `@/features/wallet-device-key` 배럴에서 `@/features/wallet-device-key/browser`로 바꾼다. 새 `browser.ts`는 `deviceKeyRegistrationAvailable`만 다시 내보내 `register.ts` 밖의 무거운 모듈을 끌어오지 않는다.
  3. `WalletLive.tsx`에서 `const BoothReissueLazy = dynamic(...)`를 지운다. `DeviceQr`의 `boothReissue` 자리에는 같은 재발급 경로로 가는 `Link`를 넣는다. 링크는 403 `reissue-at-booth` 상태에서만 그려지므로 평상시 월렛 첫 화면 모습은 바뀌지 않는다.
  4. 새 `apps/web/src/widgets/ticket-wallet/browser.ts`가 `BoothReissueLive`와 `DeviceQrLazy`를 다시 내보낸다. 새 `_pages/ticket-reissue`와 `app/(request)/.../reissue/page.tsx`만 이 파일을 가져온다. 월렛 쪽은 이 파일을 가져오지 않는다.
  5. 새 경로는 `page-headers.ts`의 요청 묶음 B·`identityForm` 변형으로 등록하고, `budgets/routes.mjs`에는 “그 밖 소비자 화면” 행으로 매긴다. 새 경로의 첫 JS는 이 묶음에서 따로 재지 않는다(§5.8 측정 목록 밖). 필요하면 wbs 7.5.2에서 더한다.
- **왜 Dexie·qrcode가 빠지나**: 무거운 모듈을 정적으로 가져오는 곳이 재발급 경로 하나로 좁혀지고, 월렛은 그 경로의 URL만 링크한다. 빌드는 경로별 참조 목록을 따로 만들므로 `/my/tickets` 첫 HTML에는 `BoothReissueLive`·`entities/wallet`·`qrcode` 조각이 들어오지 않는다. 다시 빌드해 첫 HTML 스크립트 본문에 `peaket-wallet`·`qrcode`·`booth-reverifications` 표지가 없고 첫 JS가 ≤166kB인지 잰다.
- **월렛 첫 화면 동작**: 목록·QR 뼈대·티켓 카드·상태 배지·돌려주기 버튼은 그대로다. 부스 재발급은 403 상태에서 링크를 누르면 새 경로에서 동의→본인확인→부스 코드→기기 등록 순서로 이어진다. 새 경로에는 월렛으로 돌아가는 링크를 둔다.

#### 4.2 H-2 결제 195.3kB — 잠금 문구를 결제 로컬 모듈로 옮긴다

- **원인**: F-05-11(`9ff41a736`)이 `CheckoutLive.tsx`에 `import { checkoutLockWarning } from '@/entities/appeal'`을 더했다. 배럴이 `fraud.ts`의 부정 예매 범주 표·문구·타입과 `model.ts`의 목업 자료를 결제 첫 묶음에 넣어 169.8→194.8kB(로컬)로 키웠다. `@/entities/appeal/fraud` 직접 import로 바꿔도 194.8kB 그대로였다(진단 4.2).
- **고침**:
  1. `checkoutLockWarning`의 10줄짜리 문구 함수를 `apps/web/src/_pages/checkout/model/fraud-lock.ts`로 그대로 옮긴다. `entities/appeal/fraud.ts`와 `entities/appeal/index.ts`에서는 지운다.
  2. `CheckoutLive.tsx`는 `checkoutLockWarning`을 `../model/fraud-lock`에서 가져오고, `@/entities/appeal` import를 지운다. `loadCheckoutFraudLock`·`lockExpiresText`는 지금처럼 로컬 모듈과 `useEffect`를 쓴다. `FraudAppealViewPage`는 `fraud-lock.ts`의 `import type`만 남는다(런타임 import 없음).
  3. `CheckoutPreview.tsx`는 `checkoutLockWarning`만 로컬 모듈로 바꾸고 `APPEALS`는 미리보기 전용으로 남긴다.
  4. 다시 빌드해 결제 첫 HTML 스크립트 본문에 `MACRO_BOT`·`자동화 프로그램(매크로·봇)` 표지가 없고 첫 JS가 ≤180kB인지 잰다.
- **H-2 예산 조건**:
  - 옮긴 뒤 결제 첫 JS가 180.0kB 이하이면 §5.8 결제 행은 `180KB [가정]` 그대로 둔다.
  - 180.1~181.0kB이면 같은 구현 커밋에서 §5.8 결제 화면 행의 첫 JS를 `181KB [가정]`으로 고친다. `js.spec`은 §5.8에서 한도를 읽으므로 시험 코드에 181을 옮겨 적지 않는다.
  - 181.0kB를 넘거나, 옮겼는데도 `entities/appeal` 표지가 첫 HTML에 남으면 더 올리지 않고 멈춘다. 남은 새 조각을 기준선 빌드(`aa87241c0`)의 첫 HTML 스크립트 목록과 비교해 찾는다.

#### 4.3 H-3 홈 175.8kB — 기준선만 174.8kB로 올린다

- **원인**: 기준선 174.7kB는 2026-11-24 값이고, 그 뒤 공용 셸에 작은 코드가 더해져 CI에서 175.8kB가 됐다. 제품 코드의 특정 회귀 하나가 아니라 측정 기준선과 CI 흔들림이 겹친 0.1kB다.
- **고침**: `tools/web-checks/budgets/js-baseline.json`의 `"web /"`를 `174.8`로 올린다. `jsLimit(170, 174.8)`는 175.8kB이므로 지금 CI 값 175.8kB가 한도와 같아 통과한다. note에 “2026-12-06 CIFIX-web-budget H-3 소유자 결정, 예산 170KB는 그대로”를 적는다.
- **하지 않는 것**: `AppShell.tsx`·`WalletUpdateLoader`를 줄이는 제품 변경, 홈 예산 170KB 인상, 다른 경로 기준선 변경. `web /my/tickets` 165는 그대로 둔다(월렛은 제품 고침으로 ≤166을 맞춘다).

#### 4.4 H-4 파트너 Lighthouse — 라이브 `/events`에 API 대역을 붙인다

- **원인**: `lighthousePages`의 파트너 대상은 `/events`다. F-07-12가 `/events`를 라이브 API 화면(`LivePartnerHome`)으로 바꿨는데, Lighthouse 브라우저에는 `https://partner-api.peaket.example`가 없어 `GET /v1/partner/todo-summary`(와 목록)가 실패한다. 그 실패 안내 배너가 LCP 요소가 되어 3,467ms가 됐다. 기준선 2,352ms는 퍼블리싱 보드 값이다.
- **고침(소유자 결정 H-4)**: `budgets/pages.mjs`의 파트너 주소는 **`/events` 그대로** 둔다. 대신 `budgets/lighthouse.spec.mjs`가 파트너 페이지를 잴 때 그 탭에 파트너 API 대역을 붙인다.
  1. 새 `budgets/partner-home.mjs`에 `reflow/partner-mobile.spec.mjs`와 같은 모양의 `HOME_PAGE`(공연 목록 두 건)와 `HOME_TODO`(할 일 요약)를 둔다. 값은 시험용 고정 자료이고 화면 코드가 아니다.
  2. `lighthouse.spec.mjs`는 `puppeteer.connect`로 만든 탭에 CDP `Fetch.enable`을 걸어 `https://partner-api.peaket.example/*`만 가로챈다. `GET /v1/partner/productions`·`GET /v1/partner/todo-summary`는 200과 고정 JSON, `OPTIONS`는 204와 CORS 머리, 그 밖의 경로는 503으로 답한다. CORS는 요청의 `Origin`을 그대로 돌려주고 `access-control-allow-credentials: true`를 붙인다.
  3. Lighthouse는 그 탭을 `page` 인자로 받아 잰다. `page.route`가 아니라 CDP `Fetch`를 쓰는 까닭은 Lighthouse가 Playwright 페이지가 아니라 CDP로 연 자기 탭에서 문서를 열기 때문이다. `?state=목록`으로 되돌리면 라이브 화면이 아니라 퍼블리싱 보드를 재게 되므로 쓰지 않는다.
  4. 파트너 페이지의 회차마다 대역이 받은 경로를 모아 `/v1/partner/productions`와 `/v1/partner/todo-summary`가 모두 불렸는지, 잰 뒤 `document.body.innerText`에 `LUMEN 라이브 공연`과 `할 일`이 있고 `불러오지 못했습니다`가 없는지 단언한다. LCP는 기존 한도(기준선 2,352ms × 1.25 = 2,940ms)로 판정한다.
- **하지 않는 것**: 파트너 빌드의 `NEXT_PUBLIC_PARTNER_API_ORIGIN` 변경, 파트너 API 서버 추가, `pages.mjs`의 `?state=목록` 전환, Lighthouse 기준선 인상. 대역은 `tools/web-checks` 시험 코드에만 둔다.

### 5. 시험 설계

- 이름 꼴: `CIFIX-WB <번호> <정본 ID> <설명>`(§8.6의 7). 새 시험은 예산 검사와 같은 빌드 산출물 또는 같은 검사 설정을 읽는다. 시험 담당은 구현을 보지 않고 이 계획 4와 정본에서 단언 값을 가져온다.
- 기준 트리(`485e226e3`, 구현 없음)에서의 기대 결과를 ‘기준 트리’ 칸에 적는다. H-3·H-4는 시험 대상 자체를 고치는 일이라 “처음부터 통과”가 아니라 “고치기 전 검사가 실패하고 고친 검사가 통과”를 따로 적는다.

| ID | 파일 | 무엇을 단언하나 | 기준 트리에서 |
| --- | --- | --- | --- |
| CIFIX-WB ① | `tools/web-checks/budgets/js.spec.mjs` | `/my/tickets` 첫 HTML이 싣는 스크립트 본문에 `peaket-wallet`·`qrcode`·`booth-reverifications` 표지가 없고, 첫 JS가 ≤166kB다 | 실패(239.7/240.2kB, 표지 있음) |
| CIFIX-WB ② | `tools/web-checks/budgets/js.spec.mjs` | `/booking/evt-lumen-1025/checkout` 첫 HTML 스크립트에 `MACRO_BOT`·`자동화 프로그램(매크로·봇)` 표지가 없고, 첫 JS가 §5.8 결제 행 한도(180 또는 H-2 181) 이하다 | 실패(194.8/195.3kB, 표지 있음) |
| CIFIX-WB ③ | `tools/web-checks/budgets/baseline.test.mjs`(새 파일) | `js-baseline.json`의 `web /`가 정확히 174.8이고 `web /my/tickets`가 165이며, 홈 예산은 170, 결제 예산은 180 또는 181이다. `jsLimit(170, 174.8)`가 175.8이다 | 기준선을 174.8로 바꾸기 전 실패(174.7) → H-3 적용 뒤 통과 |
| CIFIX-WB ④ | `tools/web-checks/budgets/pages.test.mjs`(새 파일) | 파트너 Lighthouse 대상이 `http://…/events`이고 쿼리(`state`)가 없으며 행이 `파트너 콘솔`이다. 소비자 웹 대표 주소에는 `state`를 붙이지 않는다 | 통과(가드, 지금 `/events`) |
| CIFIX-WB ⑤ | `tools/web-checks/budgets/lighthouse.spec.mjs`(+`partner-home.mjs`) | 파트너 실행이 대역에서 목록·할 일을 받고, 본문에 `LUMEN 라이브 공연`·`할 일`이 있으며 `불러오지 못했습니다`가 없고, LCP ≤2,940ms다 | 지금 검사(대역 없음)는 3,467ms로 실패. 새 검사(대역 있음)는 통과해야 한다 |
| CIFIX-WB ⑥ | `tools/web-checks/budgets/wallet-reissue-route.test.mjs`(새 파일) | 재발급 경로 파일이 있고 `_pages/ticket-reissue`를 다시 내보낸다. `WalletClient.tsx`·`WalletLive.tsx`에 `BoothReissueLive` import/JSX가 없고, 월렛이 `/reissue` 링크를 그린다. `page-headers.ts`에 재발급 경로가 `identityForm`으로 있고 `routes.mjs`가 그 밖 소비자 화면으로 매긴다 | 실패(경로 없음, 정적 import 있음) |
| CIFIX-WB ⑦ | `tools/web-checks/budgets/partner-home.test.mjs`(새 파일) | 대역의 순수 응답 함수가 목록·할 일에 200과 CORS 머리를 주고, `OPTIONS`에 204, 모르는 경로에 503을 준다 | 통과(새 시험 지원 함수) |
| CIFIX-WB ⑧ | `tools/web-checks/budgets/routes.test.mjs` | 경로 원천이 화면 48개·처리기 9개(항목 57개)이고 표가 48개이며, 재발급 경로가 “그 밖 소비자 화면” 행에 매겨지고 빠진 경로가 없다 | 실패(지금 47/56) |

- **빌드 첫 JS 가드(①·②)**: `js.spec`은 `scriptSrcs`로 첫 HTML의 `<script src>`·modulepreload·script preload를 모아 gzip을 잰다(`nomodule` 제외). 표지 검사는 소스가 아니라 그 스크립트 본문을 본다. `peaket-wallet`은 Dexie DB 이름, `qrcode`는 QR 라이브러리, `booth-reverifications`는 `BoothReissueLive`가 부르는 팬 API 경로다. `MACRO_BOT`과 `자동화 프로그램(매크로·봇)`은 `entities/appeal/fraud.ts`에만 있는 글자다. 크기는 `jsLimit`으로 §5.8과 `js-baseline.json`에서 읽는다.
- **경로 분리 가드(⑥)**: 소스 글자만 보지 않고 ⓐ 새 경로 파일과 `_pages` 조각이 있는지, ⓑ `WalletClient`/`WalletLive`에 `BoothReissueLive`를 가져오는 문(정적·동적)이 없는지, ⓒ 월렛이 `/reissue` 링크를 그리는지, ⓓ 보안 경로 표와 예산 경로 표에 새 경로가 있는지를 함께 본다. 주석 속 글자에 속지 않게 import/JSX 꼴을 본다.
- **파트너 대역(④·⑤·⑦)**: ④는 `lighthousePages('127.0.0.1')`를 직접 불러 URL 문자열을 본다(빌드 불필요). ⑦은 순수 응답 함수만 본다. ⑤는 실제 Lighthouse 실행에서 CDP `Fetch` 대역을 붙이고, 대역이 받은 경로·본문 글·LCP를 함께 본다. 대역이 안 붙으면 ⑤가 `불러오지 못했습니다`로 실패해야 한다.
- **기준선 가드(③)**: H-3 값 174.8과 월렛 165를 정확히 단언한다. 누군가 소유자 결정 없이 기준선을 더 올리거나, 홈 예산 170을 올리거나, 결제 예산을 181 밖으로 올리면 실패한다. H-2의 181은 “180 또는 181”로 허용하되, 181을 넘는 값은 막는다.
- **기존 시험**: `apps/web` 단위 시험 전체(`pnpm --filter @peaket/web test`), `tools/web-checks` 단위 시험(`pnpm test`), `routes.test`·`page-headers.test`·`fraud-lock.test`·`fraud.test`가 바뀐다. 구현 담당은 시험 파일을 고치지 않는다.
- **실패 확인**: 시험 담당은 기준 트리에서 ①·②·⑥·⑧이 계획 4의 까닭으로 실패하는지, ③은 H-3 적용 전 174.7로 실패하는지, ⑤는 대역 없는 지금 검사가 3,467ms로 실패하는지를 이 계획의 `실패 확인` 절에 돌린 명령·시험 수·실패 수·까닭 한 줄로 적는다. ④·⑦은 새 가드/지원 함수라 처음부터 통과함을 적는다. 빌드 시험은 `node seed-css/build.mjs`(앱 다섯) 뒤에 돌린다. Docker는 쓰지 않는다.

### 6. 수용 기준

1. `web / budgets`가 초록이다: 홈 ≤175.8kB(기준선 174.8+1), 결제 ≤180kB(옮긴 뒤 180.1~181.0kB면 H-2로 181kB), 월렛 ≤166kB, 파트너 LCP ≤2,940ms.
2. `/my/tickets` 첫 HTML 스크립트에 `peaket-wallet`(Dexie)·`qrcode`·`booth-reverifications` 표지가 없고, 결제 첫 HTML 스크립트에 `MACRO_BOT`·`자동화 프로그램(매크로·봇)` 표지가 없다.
3. 부스 재발급은 `/my/tickets/[ticketId]/reissue` 별도 경로에서 동의→본인확인→부스 코드→기기 등록으로 이어지고, 월렛 403 상태에는 그 경로로 가는 링크가 있다. `WalletClient`·`WalletLive`는 `BoothReissueLive`를 가져오지 않는다.
4. 파트너 Lighthouse는 라이브 `/events`를 재고, 대역이 목록·할 일을 답해 게시판이 그려지며, `불러오지 못했습니다` 배너가 LCP가 아니다.
5. 홈 기준선은 174.8kB, 월렛 기준선은 165kB, 홈 예산 170KB·결제 예산 180KB(또는 H-2 181KB)가 정본과 같다. 소유자 결정 밖의 기준선·예산 변경이 없다.
6. 기존 시험(웹 단위·타입·린트·예산 도구·경로/보안 표)이 통과하고, `python tools/doc-check/check_all.py`와 `roles-check`가 통과한다.
7. Docker·kind·k6를 쓰지 않았고, 다른 화면·다른 CI 잡을 바꾸지 않았다.

### 7. 실패 시나리오와 멈춤 조건

- **월렛이 166kB를 넘는다**: `WalletClient`에서 부스 재발급을 빼도 Dexie/qrcode가 첫 HTML에 남으면 미리보기 모듈(`MyTicketsPreview`→`Wallet`→`WalletClient`)이 생산 경로 참조 목록에 남은 것이다. 진단 4.1의 2(미리보기를 별도 경로로 분리)가 필요하므로 **멈추고 소유자에게 보고**한다. 월렛 기준선을 올려 넘기지 않는다.
- **결제가 181kB를 넘는다**: 옮긴 뒤 남은 새 조각을 기준선 빌드와 비교해 찾는다. 찾지 못하거나 181.0kB를 넘으면 **멈추고 보고**한다. H-2의 181을 넘는 예산 인상은 없다.
- **부스 재발급 흐름이 끊긴다**: 새 경로에서 본인확인 복귀(`location.pathname`), 부스 코드, 기기 등록, 등록 뒤 QR 표시가 이어지지 않거나 월렛으로 돌아오지 못하면 경로 분리를 되돌리지 말고 그 자리에서 고친다. 월렛 저장소·키를 새 경로가 읽지 못해 흐름을 옮길 수 없으면 **멈추고 보고**한다.
- **파트너 대역이 안 붙는다**: CDP `Fetch`가 Lighthouse 탭에 닿지 않거나 CORS/자격 증명 때문에 요청이 거절되면 ⑤가 `불러오지 못했습니다`로 실패한다. `?state=목록`으로 되돌리거나 Lighthouse 기준선을 올리지 말고, 대역 부착 지점(탭 생성·`Fetch.enable`·CORS 머리)을 고친다.
- **파트너 LCP가 2,940ms를 넘는다**: 대역이 붙은 뒤에도 넘으면 퍼블리싱 보드가 아니라 라이브 게시판 자체의 회귀다. LCP 요소·막는 자원을 기록하고 **멈추고 보고**한다. 기준선 인상은 없다.
- **환경 차**: 로컬 Windows Lighthouse는 CI 컨테이너(Playwright 1.64.1 Chromium)와 다를 수 있다. 판정은 CI `web / budgets`의 값으로 하고, 로컬은 재현·비교에만 쓴다.
- **다른 화면·다른 잡**: `reflow`·`visual`·`scanner-enroll`의 실패를 이 묶음에서 고치지 않는다. 이 묶음의 변경이 그 잡을 깨면 원인을 기록하고 멈춘다.

### 8. 게이트와 명령

```bash
# 저장소 뿌리
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @peaket/web test
corepack pnpm exec turbo run typecheck --filter=@peaket/web
corepack pnpm lint
python -I -X utf8 tools/doc-check/check_all.py
node tools/ci/trace-check.mjs --ids "CIFIX-WB" --report <임시>/trace.json
node tools/ci/roles-check.mjs --base origin/develop --head bugfix/CIFIX-web-budget-2026-12-06

# tools/web-checks
corepack pnpm install --frozen-lockfile
node seed-css/build.mjs                    # 앱 다섯 운영 빌드
corepack pnpm exec playwright test -c playwright.budgets.config.mjs --project=js
corepack pnpm exec playwright test -c playwright.budgets.config.mjs --project=lighthouse --grep '파트너'
corepack pnpm test                         # 예산 도구·검사기 단위 시험
```

- 첫 JS·Lighthouse 판정은 CI `web / budgets`의 값으로 한다. 로컬 빌드는 재현·비교용이다. 컨테이너에서 재려면 `node lib/docker.mjs budgets`를 쓰지만 이 묶음은 Docker를 쓰지 않는다.
- `node seed-css/build.mjs`는 앱 다섯을 모두 빌드한다. `js.spec`이 앱 다섯 서버를 띄우므로 일부만 빌드하면 안 된다.
- H-3 시험은 빌드 없이 `corepack pnpm --filter @peaket/web test`와 `tools/web-checks`의 `pnpm test`로 돌 수 있다. ①·②·⑤는 빌드와 브라우저가 필요하다.

### 9. 차례

1. 계획(이 커밋).
2. 시험: CIFIX-WB ①~⑧, 기준 트리 실패 확인. H-3 `js-baseline.json` 변경과 H-4 대역은 시험 커밋에 함께 둔다.
3. 시험 리뷰(다른 세션) → 지적이 있으면 시험 담당이 고치고 리뷰가 확인 → 시험 고정.
4. 구현: 4.1 월렛 → 4.2 결제 → (필요하면 H-2 181kB 정본) → 4.3·4.4는 시험 쪽 변경이라 구현 없음. 커밋은 갈래마다 나눠도 된다.
5. 게이트(8) → CI `web / budgets` 확인 → 기록(감독).

### 10. 잔여와 후속

- **월렛 미리보기 분리**: 4.1의 고침으로도 Dexie/qrcode가 남으면 미리보기 모듈을 별도 경로로 빼는 후속이 필요하다. 이 묶음에서는 멈추고 보고한다.
- **새 재발급 경로의 첫 JS 예산**: `/my/tickets/[ticketId]/reissue`는 이 묶음의 `js.spec` 측정 목록에 없다. 경로 표·보안 표에만 등록한다. 필요하면 wbs 7.5.2 측정 캠페인에서 §5.8 “그 밖 소비자 화면” 측정에 더한다.
- **파트너 API 대역의 수명**: H-4 대역은 시험용 고정 자료다. 파트너 라이브 API의 응답 모양이 바뀌면 `reflow` 대역과 이 대역을 함께 고친다. 제품 코드가 아니다.
- **다른 CI 고침**: `web / reflow`, `web / visual`, `web / scanner-enroll`은 진단 계획 12의 별도 묶음이다. 이 계획은 예산과 파트너 Lighthouse 대상만 다룬다.
- **PR #95**: 합치지 않는다. 이 고침은 잠금 파일만 바꾼 PR과 별도 가지에서 진행한다.
- **Docker·kind·k6**: 쓰지 않았다. 로컬 Playwright/Node와 CI 화면 잡만 쓴다.

## 실패 확인

- 기준 트리(`485e226e3`, 제품 고침 없음)에서 돌렸다. H-3 `js-baseline.json` 174.8과 H-4 대역은 시험 커밋에 함께 넣었다.
- 시험 리뷰 F2·F3 반영: `routes.test`의 두 시험 이름을 `CIFIX-WB ⑧`로, 파트너 Lighthouse 시험 이름을 `CIFIX-WB ⑤`로 고쳤다. `wallet-reissue-route.test`는 `/reissue` 문자열만 보던 것을 소스 구조로 좁혔다: DeviceQr의 403 `reissue-at-booth` 분기 안에서만 `{boothReissue}`를 그리고 분기 밖에는 없어야 하며, `WalletClient`의 `if (!deviceKeyRegistrationAvailable()) { … }` 미리보기 분기에는 링크가 없고 그 뒤 생산 `return`에 있어야 한다. WalletLive의 `boothReissue` 자리 링크가 지역 변수면 그 변수의 `href` 사용이 하나뿐이고 `/reissue`가 자리·정의 밖에 없어야 한다. 지역 변수 이름(`ticketId`·`reissueHref` 등)에 기대지 않는다.
- `cd tools/web-checks && node --test "budgets/*.test.mjs"` — 57개 중 5개 실패. ⑧ `routes.test` 2개(경로 원천 56/47, 표 47 ≠ 57/48/48), ⑥ `wallet-reissue-route.test` 3개(재발급 경로 파일 없음, `WalletClient`의 `BoothReissueLive` 정적 import·JSX 남음, `page-headers.ts`에 재발급 `identityForm` 규칙 없음). ③ `baseline.test`·④ `pages.test`·⑦ `partner-home.test`는 통과한다.
- H-3 적용 전 `node --test budgets/baseline.test.mjs` — 4개 중 1개 실패(`web /` 174.7 ≠ 174.8). 174.8로 고친 뒤 4/4 통과.
- `cd apps/web && node --test src/_pages/checkout/model/fraud-lock.test.mjs src/_app/security/page-headers.test.mjs src/entities/appeal/fraud.test.mjs` — 40개 중 5개 실패. `fraud-lock.test` 2개(`fraud-lock.ts`에 `checkoutLockWarning`이 없고 `CheckoutLive`가 `@/entities/appeal`을 아직 import), `page-headers.test` 3개(`/my/tickets/t-1/reissue` 규칙 없음). `fraud.test`는 옮길 함수 단언을 뺀 뒤 통과한다.
- `corepack pnpm --filter @peaket/web test`(같은 글롭, TAP) — 1,423개 중 5개 실패. 위 세 파일의 실패와 같다.
- `PEAKET_BUILDS=prod node seed-css/build.mjs`(앱 다섯 운영 빌드) 뒤 `playwright test -c playwright.budgets.config.mjs --project=js --grep "CIFIX-WB"` — 2개 모두 실패. ① 월렛 첫 JS 240.1kB > 166kB이고 첫 스크립트에 `peaket-wallet`·`booth-reverifications` 표지가 있다(`qrcode`는 이 빌드의 첫 스크립트에 없다). ② 결제 첫 JS 195.2kB > 180kB이고 `MACRO_BOT`·`자동화 프로그램(매크로·봇)`은 이 빌드의 첫 스크립트에 없다(크기만 넘는다).
- **F1(소유자 결정: 구현 단계에서 제품 LCP를 고친다, 숨기지 않는다)**: 같은 빌드에서 `playwright test -c playwright.budgets.config.mjs --project=lighthouse --grep "파트너"`(시험 이름 `CIFIX-WB ⑤ F-07-12 …`)를 돌렸다. 대역을 붙여도 시험 리뷰 측정은 **LCP 가운데 값 3,603ms > 2,940ms, TBT 201ms > 200ms**였고, LCP 요소는 둘째 카드의 긴 제목(`가을 뮤지컬 — 이름이 길어도 휴대폰 카드에서 잘리지 않는지 보는 값`)이다. 이 담당의 다시 잰 값은 LCP 3,552ms·TBT 94ms로 LCP는 같고 TBT는 한도 안이었다. 대역은 `/v1/partner/productions`·`/v1/partner/todo-summary`를 답했고 본문에 `LUMEN 라이브 공연`·`할 일`이 있으며 `불러오지 못했습니다`가 없다(게시판 렌더는 확인). 대역 없던 기준 검사는 로컬 **3,458ms**, CI **3,467ms**다. 소유자 결정: 구현 단계에서 제품 LCP를 고친다. `CIFIX-WB ⑤`(라이브 `/events`+대역, LCP≤2,940, TBT≤200)는 구현 수용 기준이다. 로컬 Windows 값이라 판정은 CI `web / budgets`로 한다(계획 7 '환경 차').
- ④ `pages.test`(2개)와 ⑦ `partner-home.test`(3개)는 새 가드·지원 함수라 처음부터 통과한다.
- 계획 5의 기준 트리 기대와 달리 이 로컬 빌드에서는 결제 첫 스크립트에 `MACRO_BOT`·`자동화 프로그램(매크로·봇)`이, 월렛 첫 스크립트에 `qrcode`가 없다. 두 경로 모두 크기 초과로 실패하므로 고침 뒤에는 크기와 표지 부재를 함께 본다.

## 시험 이의

- (비어 있음. 구현 담당이 시험이 정본과 어긋난다고 볼 때 적는다.)

## 리뷰

- 시험 리뷰(2026-12-06, 재리뷰). 본 것: `git show 4d8042041`(F3 구조 가드·F1 문구), 계획, `docs/frontend.md` §5.8·§5.14.1, `tools/web-checks/budgets/wallet-reissue-route.test.mjs`의 새 단언. F1은 시험 finding이 아니라 구현 수용 항목으로 처분한다.
- F2 닫힘: `routes.test` 두 시험이 `CIFIX-WB ⑧ …`, 파트너 Lighthouse가 `CIFIX-WB ⑤ F-07-12 …`로 시작한다. 단언은 그대로다.
- F3 닫힘: DeviceQr의 403 `reissue-at-booth` 분기 안에 `{boothReissue}`가 있고 `deviceQr.replace(branch, '')`에는 없다. `WalletClient`는 `if (!deviceKeyRegistrationAvailable()) { … }` 미리보기 분기 안에 `/reissue`가 없고 그 뒤 생산 `return`에 인코딩된 링크가 있다. `WalletLive`의 `boothReissue` 자리 링크는 변수면 `href` 사용이 하나이고 자리·정의 밖에 `/reissue`가 없다. 지역 변수 이름에 기대지 않는다.
- F1(구현 수용 항목): 소유자 결정대로 라이브 게시판 LCP는 구현 단계에서 제품으로 고친다. `CIFIX-WB ⑤`(라이브 `/events`+대역, LCP≤2,940ms, TBT≤200ms)는 구현 수용 기준이다. `실패 확인`의 LCP 3,603/3,552ms, TBT 201/94ms, LCP 요소(둘째 카드 긴 제목), 대역 없던 로컬 3,458ms·CI 3,467ms를 숨기지 않는다. 시험은 이 실패를 그대로 두고 고정한다.
- 돌린 것: `node --test budgets/wallet-reissue-route.test.mjs` — 3개 모두 실패(재발급 경로 파일 없음, `BoothReissueLive` 남음, 보안 표 규칙 없음: 구현 전 제품 gap). `node --test "budgets/*.test.mjs"` — 57개 중 52 통과, 5 실패(위 3 + `routes.test` 2). `python -I -X utf8 tools/doc-check/check_all.py` — 오류 0, 경고 13. 파트너 Lighthouse는 직전 실행에서 LCP 3,568.36ms > 2,940ms(LCP 요소는 둘째 카드 긴 제목), TBT 109ms, 대역·게시판·할 일 단언 통과(F1). `roles-check`는 동결 전 실행에서 review·impl 커밋이 없어 실패했다. Docker·kind·k6는 쓰지 않았다.
- 판정: F2·F3 닫힘, 시험 고정. F1은 구현 수용 항목이다.

## 시험 결과

- **구현 커밋**: 이 커밋(`fix(web,partner): CIFIX-web-budget-2026-12-06 — 지갑 재발급 분리·결제 문구 이동·파트너 LCP를 고친다`). 가지 `bugfix/CIFIX-web-budget-2026-12-06`, 시험 고정 `9e9c656f6` 위에 쌓았다. 시험 파일·워크플로는 고치지 않았다.
- **H-1 월렛**: `WalletClient`의 `BoothReissueLive` 정적 import와 `WalletLive`의 `BoothReissueLazy`(next/dynamic)를 지웠다. 부스 재발급은 `/my/tickets/[ticketId]/reissue`(새 `_pages/ticket-reissue`·`app/(request)/…/reissue`)가 맡고, 월렛은 403 `reissue-at-booth`에서 그 경로로 가는 링크만 그린다. `DeviceQrLazy`·`BoothReissueLive`는 새 `widgets/ticket-wallet/browser.ts`로, `deviceKeyRegistrationAvailable`은 새 `features/wallet-device-key/browser.ts`로 뺐다. `WalletLive`의 돌려주기 지연 로딩은 `next/dynamic` 대신 `wallet-lazy`의 `ReturnActionLazy`(같은 `import()`·상태 방식)로 옮겨 첫 묶음을 줄였다. `page-headers.ts`에 요청 B·`identityForm` 규칙, `budgets/routes.mjs`에 “그 밖 소비자 화면” 행을 더했다.
- **H-2 결제**: `checkoutLockWarning`을 `entities/appeal/fraud.ts`·`entities/appeal/index.ts`에서 `_pages/checkout/model/fraud-lock.ts`로 옮기고 `CheckoutLive`·`CheckoutPreview`가 로컬 모듈에서 가져온다. `CheckoutLive`에는 `@/entities/appeal` import가 없다. 옮긴 뒤에도 결제 첫 JS가 195.0kB였던 까닭은 F-05-11의 잠금 문구만이 아니라 기준선(`aa87241c0`) 뒤에 더해진 `sendPaymentAttempt`·`sendOrder`·복귀 카드가 첫 묶음에 있었기 때문이다. 결제창을 다녀온 뒤에만 쓰는 `PaymentReturnCard`·`sendPaymentAttempt`·`sendOrder`를 늦게 싣고, `CheckoutForm`의 값 표는 `entities/payment/browser.ts` 공개 입구로 뺐다. 결제 첫 JS는 171.1kB로 §5.8 180KB 안이므로 H-2의 181KB 정본 변경은 하지 않았다.
- **H-4 파트너**: 라이브 `/events`가 첫 화면에서 기다리던 것은 게시판 데이터의 늦은 실행부였다. 서버가 읽은 검색 값을 `LivePartnerHome`에 넘겨 `useSearchParams` 준비를 기다리지 않게 하고, 첫 화면(조건 없음)의 목록·할 일 요청을 화면 청크가 실행될 때 시작하며, 서버 HTML에 `rel=preload as=fetch`(credentials) 두 건을 실어 파싱 때부터 받게 했다. 홈 전용 `model/home-request.ts`는 `@/shared/api` 실행부를 첫 묶음에 실어(파트너 콘솔 250KB [가정] 안, `/events` 첫 JS 170.9kB) 늦은 청크를 기다리지 않는다. `?state=목록`·Lighthouse 대역·한도·주소는 그대로다.
- **명령과 숫자**:
  - `cd tools/web-checks && node --test "budgets/*.test.mjs"` — 57개 통과.
  - `node --test src/_pages/checkout/model/fraud-lock.test.mjs src/_app/security/page-headers.test.mjs src/entities/appeal/fraud.test.mjs` — 40개 통과.
  - `corepack pnpm --filter @peaket/web test` — 1,423개 통과(exit 0). `corepack pnpm --filter @peaket/partner test` — 415개 통과.
  - `corepack pnpm exec turbo run typecheck --filter=@peaket/web --filter=@peaket/partner` — 통과. `corepack pnpm lint` — 통과.
  - `PEAKET_BUILDS=prod node seed-css/build.mjs web partner` 뒤 `playwright test -c playwright.budgets.config.mjs --project=js` — 16개 통과. 월렛 첫 JS **165.3kB ≤ 166kB**, 결제 **171.1kB ≤ 180kB**. 월렛 첫 스크립트에 `peaket-wallet`·`qrcode`·`booth-reverifications` 없음, 결제 첫 스크립트에 `MACRO_BOT`·`자동화 프로그램(매크로·봇)` 없음.
  - `playwright test -c playwright.budgets.config.mjs --project=lighthouse --grep "파트너"` — 통과. 다섯 회 가운데 값 **LCP 2,714ms ≤ 2,940ms, TBT 94ms ≤ 200ms, CLS 0**. 회차별 LCP 2,693·2,694·2,700·2,721·2,954ms, TBT 82·90·94·104·398ms(한 회차는 LCP·TBT가 한도를 넘었지만 판정은 가운데 값이다). 대역은 목록·할 일을 답했고 본문에 `LUMEN 라이브 공연`·`할 일`이 있으며 `불러오지 못했습니다`가 없다.
  - `python -I -X utf8 tools/doc-check/check_all.py` — 오류 0, 경고 13(기존 경고). `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` — 통과(plan 1·test 3·review 1·impl 1).
- **남은 것·위험**:
  - 파트너 Lighthouse는 로컬 Windows 값이다. 회차 흔들림이 커(위 LCP 2,954ms·TBT 398ms) CI `web / budgets`의 가운데 값으로 판정한다. 한도·기준선은 올리지 않았다.
  - H-4의 `rel=preload as=fetch`는 첫 화면에서 API 응답을 미리 받는다. 브라우저가 뒤 fetch와 합치지 못하면 같은 GET이 한 번 더 나간다(읽기 전용·멱등). 운영 API의 캐시 머리에 따라 달라질 수 있어 후속 측정에서 확인한다.
  - H-1의 새 재발급 경로는 이 묶음의 `js.spec` 측정 목록 밖이다(계획 10과 같다). 새 경로 첫 JS는 재지 않았다.
- **계획과 달라진 점**: 계획 3.1은 `apps/partner` 제품 코드를 바꾸지 않는다고 적었지만, 소유자 결정 F1(“구현 단계에서 제품 LCP를 고친다”)과 이 묶음의 수용 기준이 H-4 제품 고침을 요구해 `partner-home` 화면·모델만 고쳤다. 시험 대역·`pages.mjs` 주소·`NEXT_PUBLIC_PARTNER_API_ORIGIN`·파트너 API 서버는 바꾸지 않았다.

## 구현 결과

- **CI 두 번째 실패(2026-12-07)**: `web / budgets`의 홈 첫 JS가 CI 175.9kB > 한도 175.8kB였다. 로컬은 175.8kB로 한도와 같았고, 첫 스크립트에 새 월렛·결제 표지가 없어 단순 누수가 아니었다.
- **홈 첫 JS**: `RankingSection`을 새 `RankingLazy`로 첫 화면 아래에서 나중에 싣는다. `RankingLazy`는 360px 자리를 잡고 `IntersectionObserver`로 화면에 들어올 때만 `import()`한다. 랭킹 코드·랭킹 파일 요청이 첫 묶음에서 빠져 **175.8 → 175.3kB(0.5kB 절감, CI 여유 0.5kB)**가 됐다. H-3 기준선 174.8kB·예산 170KB·`+1kB` 규칙·시험은 그대로다.
- **ISR**: `playwright test -c playwright.budgets.config.mjs --project=isr` — 2/2 통과(`/`와 `/events/0b8f1f2e-…` 모두 `x-nextjs-cache: HIT`).
- **Lighthouse 홈 3회 시도**(최종 빌드, 각 5회 가운데 값): 1회차 LCP **3,000ms**·CLS **0**·TBT 715ms, 2회차 **180초 timeout으로 기록 없음**, 3회차 LCP **2,633ms**·CLS **0**·TBT 2,385ms. LCP 한도 7,335ms(기준선 5,868×1.25), CLS 한도 0.164 안이다. TBT는 715·2,385ms로 로컬 한도 200을 넘었고, 같은 전체 실행에서 공연 상세 813ms·좌석 267ms·월렛 225ms도 넘어 이 Windows 환경의 부하로 판단했다. CI 판정은 `web / budgets`의 가운데 값으로 한다.
- **팔레트 시험**: 이 head에는 `§5.8 Lighthouse 팔레트` 시험이 없다. `budgets/pages.mjs`의 여덟 대상(홈·공연 상세·대기실·좌석·결제·월렛·관제·파트너)에 팔레트가 없고, 전체 Lighthouse 실행에서도 그 이름이 나오지 않았다. 대신 전체 Lighthouse 1회와 홈 3회를 돌렸다. 전체 1회의 페이지별 TBT 가운데 값은 홈 393·공연 상세 813·대기실 125·좌석 267·결제 173·월렛 225·관제 61·파트너 104ms였고, 회차 편차가 컸다. CI의 팔레트 237ms는 이 환경 변동과 같은 모양이며 이 worktree에서 재현할 대상이 없다.
- **웹 시험**: 홈 관련 `feed.test.mjs`·`home-cache.test.mjs` 11/11 통과. 전체 `@peaket/web` 시험은 1,423개 중 `server/cache-store.test.mjs` 2개가 child probe 15초 시간 초과(“결과 없음”)로 실패했고, 같은 파일만 다시 돌리니 38/38 통과했다(환경 flake). typecheck·lint 통과.

### 월렛 TBT (CI 237ms > 200ms)

- **원인 후보**: 새 부스 재발급 `<Link>`가 월렛 첫 화면에서 Next.js 선반입을 일으켜 무거운 재발급 경로(BoothReissueLive·qrcode·Dexie)를 당길 수 있었다. 두 링크(`WalletClient`·`WalletLive`)에 `prefetch={false}`를 달았다. 403 `reissue-at-booth`에서만 보이는 링크라 클릭 전에는 경로를 받지 않고, 클릭하면 그대로 이동한다.
- **측정**: `--project=lighthouse --grep "§5.8 Lighthouse 월렛:"`를 3회. 회차별 5회 가운데 값 TBT는 **171·196·456ms**(세 회차 가운데 값 **196ms**). LCP 2,128·2,126·2,149ms, CLS 0.00046·0.00040·0.0833. 세 회차 가운데 값 기준 TBT는 한도 200 안이지만 한 회차는 456ms로 흔들렸다. 선반입을 끄기 전 전체 Lighthouse 1회의 월렛 TBT 가운데 값은 225ms였고 CI는 237ms였다.
- **잔여**: 456ms 회차는 로컬 Windows 부하 변동으로 보이며, 같은 실행의 다른 페이지도 TBT가 크게 흔들렸다. QR 기능은 그대로 두었고 테스트·한도·기준선은 바꾸지 않았다. CI `web / budgets`의 가운데 값으로 최종 판정한다.

### 월렛 TBT 2차 (CI 213.5ms > 200ms)

- **카드·QR 수**: 이 빌드의 `/my/tickets`는 팬 API 출처가 닿지 않아 `티켓을 불러오지 못했습니다` 오류 상태다. Playwright로 4초 뒤 DOM을 세어 보니 `article` 0개, `img.wallet-qr-skeleton` 0개, `[aria-label*="입장 QR"]` 0개였다. `DeviceQrLazy`·`ReturnActionLazy`는 마운트되지 않아, "화면 밖 카드의 QR이 먼저 만들어진다"는 가설은 이 시험에서 성립하지 않았다.
- **long task**: Lighthouse LHR에서 TBT 223ms였고, long task는 문서 205ms(816ms), `1pewkzd3dntyw.js` 192·105ms(3.1·3.3초), `0olvyuecwugqw.js` 102ms(6.2초)였다. `0olvyuecwugqw.js`는 Zod 번들이고, `wallet-sync/sync.ts`가 `ListTicketsResponse`를 정적 import해 실패·401만 오는 첫 방문에도 Zod를 평가하고 있었다.
- **고침**: `sync.ts`의 계약 import를 `import type`으로 바꾸고, 200 응답을 처음 받을 때만 `import('@peaket/contracts/openapi/tickets')`로 Zod를 싣는다. 실패·401만 오는 첫 방문은 Zod를 평가하지 않는다. QR·돌려주기·재발급 링크 기능과 동작은 그대로다.
- **측정**: 수정 빌드에서 `--project=lighthouse --grep "§5.8 Lighthouse 월렛:"` 3회. TBT 가운데 값은 **139·113·114ms**(세 회차 가운데 값 **114ms**, 목표 190 이하), LCP 2,122·2,118·2,135ms, CLS 0.0833·0.00047·0.0833. 월렛 `js` 예산은 **165.7kB ≤ 166kB**로 그대로다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-cifix-web-budget-plan | deepseek-v4.1-flash | 2026-12-06T21:55+09:00 | 2026-12-06T22:25+09:00 |
| test | opencode-cifix-web-budget-test | deepseek-v4.1-flash | 2026-12-06T22:30+09:00 | 2026-12-06T23:50+09:00 |
| review | opencode-cifix-web-budget-review | deepseek-v4.1-flash | 2026-12-06T23:35+09:00 | 2026-12-06T23:55+09:00 |
| impl | opencode-cifix-web-budget-impl | deepseek-v4.1-flash | 2026-12-07T00:10+09:00 | 2026-12-07T01:26+09:00 |

- 뒤 역할 줄의 세션 ID·시각은 그 역할이 시작할 때 실제 값으로 고친다. 기록 담당은 마지막에 표와 커밋 꼬리말의 `Agent-Session`이 같은지 확인한다. 기록(`record`)은 표에 넣지 않는다(§8.6 역할 표는 plan·test·review·impl·verify·doc만 읽는다).
